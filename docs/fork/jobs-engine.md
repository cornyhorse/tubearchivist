# Work queue (jobs engine)

Step 1 of the UX build-out. It replaces the batch Celery tasks with a jobs
table in Postgres, so a subscription check no longer blocks downloads and no
request is silently dropped. The API is section 1 of
[`../ux-api-contract.md`](../ux-api-contract.md).

## Why a scan blocked downloads (before)

This was reproduced against `main` at 645132a4 with a characterization test:
3 subscribed channels, `auto_start` on, the Celery broker recorded.

1. `update_subscribed` ran **one task for every channel and playlist**
   (`SubscriptionScanner.scan` → `PendingList.parse_url_list`). Found videos
   were written to the queue after each channel, but no download was
   requested during the scan. The test recorded **zero** broker sends while
   channels 1–3 were scanned.
2. Only after the whole scan returned did it send **one**
   `download_pending(auto_only=True)`, and only if
   `subscriptions.auto_start` was on (it is off by default). With it off,
   nothing downloaded until the 16:00 schedule or a click.
3. A second "Rescan subscriptions" or "Start download" while one ran was
   **dropped**. `TaskManager.is_pending` found the earlier run, printed
   "already running" and returned `None`. Nothing was queued.
4. The workers run `--concurrency 4`, so pool slots weren't the
   bottleneck. Task design was: one batch task per kind of work, a same-name
   guard, and the download hand-off at the very end.
5. Scans sleep `sleep_interval` (default 5–15 s) per extracted video, so a
   check of many channels takes a long time, and downloads waited for all of
   it.

## What replaces it

- **`jobs.Job`**: one row per unit of work. Its fields are type, target, lane, priority, status, attempts, restarts, progress, error, result, created_by, parent, depends_on, not_before (retry backoff and debounce), and heartbeat.
- **Lanes** (`jobs.Lane`): `scan` (2 at once), `download` (1, at least 10 s between starts, as the old sleep did), `postprocess` (1) and `maintenance` (1). They run in parallel. Concurrency, pause and rate limit are set per lane.
- **`pump()`** claims due jobs per lane with `SELECT … FOR UPDATE SKIP LOCKED` and sends `run_job(id)` to Celery. It runs after every enqueue, after every job ends, from a 60 s beat entry as a safety net, and as a delayed call when a rate limit or backoff is due.
- **Merge, never drop.** A partial unique index allows one waiting (queued or paused) job per `dedupe_key` (`type:target`). A repeat request merges into it: the priority goes up and `merged` is counted. Newer params replace older ones, except where that would lose something (`merge.py`, registered per job type): checks keep "download now" and keep a request for another scan whole under `also`, to be done by the same job, and a manual reindex keeps the daily selection. A request made while the job runs queues a new job behind it.
- **Streaming scans.** `check_subscriptions` queues one `check_channel` or `check_playlist` job per subscription. `PendingList(on_added=…)` stores each found video as soon as it's parsed. The handler then queues its `download_video` job, so downloading starts while the scan goes on. `jobs/tests/test_handlers.py::test_channel_check_downloads_while_scanning` checks this: the first video's download is running before the scan reaches the second video.
- **Post-processing** (playlists, comments, embedded metadata, then the Emby write) is one merged `post_download` job. It waits 60 s after a download, and defers itself while a download runs or is about to run. Paused downloads, a paused lane and downloads held back by an outage are not waited for. The Emby write is queued even if a step failed.
- **Unknown tabs.** A check of a channel whose tabs aren't known looks at every type of video up to its configured size (0 leaves the type out). Only an explicit request (`entries` without a limit) scans the whole channel.
- **"Download now"** on a video that was found before, waiting, failed or ignored, puts it back in the queue and downloads it.
- **Outages.** When YouTube can't be reached (5 minutes) or asks for proof of not being a bot (60 minutes), the job gets its attempt back and every queued download waits that long: `Defer(…, hold_lane=True)`. The hold is stored on the lane (`held_until`, `held_reason`), so downloads queued later wait too and don't extend it. Storing a valid cookie or resuming the lane ends it early (`release_lane`). The reason is the job's progress message while it waits.
- **The old task names stay.** Schedules, the old `/api/task/` endpoints and the views that call `.delay()` keep working. Each task now only queues jobs: schedules at low priority, people at high priority. Schedules pass `created_by=schedule` through their kwargs, which `ta_startup` sets.
- **Stop, cancel and pause** are cooperative. Only job types registered as `stoppable` look at a stop while they run (checks, downloads, archive import); the others offer no stop once they run. A job that finished its work before it saw the stop is `done`. Worker classes already call `task.is_stopped()`, and `JobContext` provides it along with `send_progress()`. The old UI's redis progress messages keep working, with id `job-<id>`, and its stop button reaches the job.
- **Recovery.** A thread writes the heartbeat every 30 s while a handler runs, so a quiet job isn't taken for dead. A running job with no heartbeat for 15 minutes lost its worker: it is queued again while it has attempts left, else it failed. At startup, running jobs go back to the queue and the Emby locks are cleared. A restart uses up no attempt. The third restart during the same job fails it, so one that kills the container is given up. `run_job` names the start it was sent for, so an old broker message can't run a job twice.
- **Emby locks** last 10 minutes and are renewed every minute while their holder lives.
- **Old jobs** are deleted at startup and by the daily version check: finished ones after 30 days, failed ones after 90. A job that a remaining one names as parent or dependency stays.
- `docker_assets/run.sh` now starts the worker with `--concurrency 6`. The lanes need 5 slots together, and a spare slot is left for the thin scheduler tasks.

## Not changed here

- `Download.auto_start` and the `priority` status still work. "Priority" now means "queue a high priority download job".
