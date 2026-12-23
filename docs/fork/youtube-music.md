# Music from YouTube Music

Songs don't belong in a video library. TA downloads them, and utunes, a
separate app that owns the music library, files them. TA keeps a record of what it downloaded, not
the songs.

## Who does what

| Step | Who |
|---|---|
| Read an album, a playlist or a song link; show what of it was downloaded before | TA |
| Download the audio (YouTube's own AAC, not converted), check it's whole, write tags and cover | TA |
| Copy it into an ingest batch, scan it, prepare it (format `keep`) | utunes, asked by TA |
| **Review the batch, pick the library, land it** | **a person, in utunes** |
| Delete the copies in the handoff folder, note where each song landed | TA |

TA never lands a batch, and never writes to the music library or to the
music in the media server.

## States of an album

`MusicAlbum.status`; the API adds `stopped` for an album whose job was
stopped or cancelled.

| State | Meaning | Next |
|---|---|---|
| `downloading` | the `music_download` job is queued or running | `ready`, or `incomplete` after two attempts |
| `incomplete` | songs are missing; a person tries again, sends what is there or drops it | |
| `ready` | the folder is complete, utunes doesn't have it yet | `processing` |
| `processing` | utunes copies, scans or prepares it | `review` |
| `review` | waits for a person in utunes | `landed`, `returned` |
| `returned` | discarded in utunes, or utunes doesn't know it any more; TA still has its copies | a person sends or drops it; if the copies are gone, downloads it again |
| `landed` | done, TA's copies are deleted | |
| `removed` | dropped by a person, TA's copies are deleted | |

The beat task `music_poll` moves albums on every two minutes, and the
download job calls it when it's done. When utunes is down nothing changes
and the album says why.

## What must hold

- **No second batch.** Each handoff has a token (`ta-<hex>`) in its folder
  name and in the note of the batch. Before TA starts a batch it looks for
  that note, so a lost answer or a restart doesn't send an album twice.
- **Nothing half done is handed over.** Songs are written in a hidden folder
  (`.ta-…`, which utunes skips) and the folder is renamed when it's complete.
- **Nothing is deleted too early.** Copies go only when the batch with this
  token has landed and every song in the folder is accounted for: landed, left
  out by a person, or skipped by utunes as a duplicate. Otherwise the album is
  `returned` and its copies stay.
- **The record stays.** `MusicTrack.downloaded_at` is never cleared. It is in
  the backup zip (`music`) and a restore brings it back. A restore never
  deletes what is newer; to an album that was added again it only adds which
  songs were downloaded before.

## Setup

Environment only, so the token is never in the database, a backup or the API.

| Variable | |
|---|---|
| `TA_MUSIC_DIR` | handoff folder in TA's container. Outside every library of the media server |
| `TA_UTUNES_PATH` | the same folder as utunes sees it (default: `TA_MUSIC_DIR`). Mount it read-only there and list it in `UTUNES_INGEST_ROOTS` |
| `TA_UTUNES_URL` | where TA reaches utunes |
| `TA_UTUNES_WEB_URL` | where a browser reaches it (default: `TA_UTUNES_URL`) |
| `TA_UTUNES_TOKEN` | a utunes API token of an administrator with only `music:ingest` |

Without the folder, the URL and the token the Music page says what is
missing, and nothing else changes.

## Known limits

- A song from a playlist, or a lone song of an album, has no track number:
  YouTube doesn't say it. utunes won't land it until a person enters one. An
  album link has them all. When YouTube doesn't name the album either, utunes
  suggests the name of the handoff folder, with its token: change it there.
- Songs come as AAC at about 130 kbit/s, which is what YouTube offers without
  a Premium account.
- Links are added by hand. TA doesn't follow artists.
