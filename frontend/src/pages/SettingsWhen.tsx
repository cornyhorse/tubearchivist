import LoadError from '../components/LoadError';
import Notifications from '../components/Notifications';
import SettingsNavigation from '../components/SettingsNavigation';
import SettingsSection from '../components/settings/SettingsSection';
import ScheduleField, { ScheduleExtra } from '../components/settings/ScheduleField';
import loadSchedule from '../api/loader/loadSchedule';
import loadScheduledJobs from '../api/loader/loadScheduledJobs';
import createTaskSchedule, { TaskScheduleNameType } from '../api/actions/createTaskSchedule';
import deleteTaskSchedule from '../api/actions/deleteTaskSchedule';
import useAppSettings from '../functions/useAppSettings';
import useLoad from '../functions/useLoad';
import { WHEN_FIELDS } from '../configuration/settingsFields';

type ScheduleDef = {
  name: TaskScheduleNameType;
  label: string;
  help: string;
  offText: string;
  extra?: Omit<ScheduleExtra, 'value'>;
};

const SCHEDULES: ScheduleDef[] = [
  {
    name: 'update_subscribed',
    label: 'Check channels for new videos',
    help: 'Checks every subscribed channel and playlist for new uploads. Found videos your rules allow are queued for download.',
    offText:
      'Off. Channels are only checked when you press “Check channels for new videos” on Found videos.',
  },
  {
    name: 'download_pending',
    label: 'Download queued videos automatically',
    help: 'Downloads every found video that isn’t ignored.',
    offText:
      'Off. Videos found by channel checks wait on Found videos until you press “Download all allowed”.',
  },
  {
    name: 'check_reindex',
    label: 'Refresh old videos',
    help: 'Re-reads titles, descriptions, thumbnails and counts from YouTube for videos and channels not refreshed for a while.',
    offText: 'Off. Metadata is only refreshed when you ask for it on a video, channel or playlist.',
    extra: { key: 'days', label: 'Refresh items older than', unit: 'days' },
  },
  {
    name: 'thumbnail_check',
    label: 'Check thumbnails',
    help: 'Finds missing thumbnails and downloads them again, and removes ones no longer used.',
    offText: 'Off. Missing thumbnails stay missing until you run it from Maintenance.',
  },
  {
    name: 'run_backup',
    label: 'Back up the database to a zip file',
    help: 'Writes a zip backup to cache/backup. Snapshots (in Maintenance) are faster and usually better.',
    offText: 'Off. Zip backups are only made when you start one from Maintenance.',
    extra: { key: 'rotate', label: 'Keep the newest', unit: 'backups' },
  },
];

const loadSchedules = async () => {
  const [schedules, jobs] = await Promise.all([
    loadSchedule(),
    // only for the next run times
    loadScheduledJobs().catch(() => undefined),
  ]);
  return { schedules: schedules.data ?? [], jobs: Array.isArray(jobs?.data) ? jobs.data : [] };
};

const SettingsWhen = () => {
  const { config, save, error, reload } = useAppSettings();
  const { data: planned, error: schedulesError, reload: reloadSchedules } = useLoad(loadSchedules);
  const saveSchedule =
    (name: TaskScheduleNameType) =>
    async (schedule: string | null, extra?: Record<string, number>) => {
      if (schedule === null) {
        await deleteTaskSchedule(name);
      } else {
        await createTaskSchedule(name, { schedule, ...(extra ? { config: extra } : {}) });
      }
      reloadSchedules();
    };

  return (
    <>
      <title>TA | When</title>
      <div className="boxed-content readable">
        <SettingsNavigation />
        <Notifications pageName={'all'} />
        <div className="title-bar">
          <h1>When</h1>
          <p className="ux-help">
            What TA does on its own, and when. The times you set are in the server’s time zone (its
            TZ setting); the next run is shown in yours. Frequent checks risk being blocked by
            YouTube; once or twice a day is usually enough.
          </p>
        </div>

        <LoadError error={error} retry={reload} />
        <SettingsSection
          id="after-checks"
          title="After a check"
          fields={WHEN_FIELDS}
          config={config}
          onSave={save}
        />

        <SettingsSection id="schedules" title="Schedules">
          <LoadError error={schedulesError} retry={reloadSchedules} />
          {!planned && !schedulesError && <p>Loading…</p>}
          {planned &&
            SCHEDULES.map(def => {
              const current = planned.schedules.find(item => item.name === def.name);
              const server = planned.jobs.find(item => item.name === def.name);
              return (
                <ScheduleField
                  key={def.name}
                  label={def.label}
                  help={def.help}
                  offText={def.offText}
                  schedule={current?.schedule}
                  serverNextRun={server?.next_run ?? current?.next_run_at}
                  extra={
                    def.extra && {
                      ...def.extra,
                      value: current?.config?.[def.extra.key],
                    }
                  }
                  onSave={saveSchedule(def.name)}
                />
              );
            })}
        </SettingsSection>
      </div>
    </>
  );
};

export default SettingsWhen;
