import { ReactNode, useState } from 'react';
import loadBackupList, { BackupListType } from '../api/loader/loadBackupList';
import SettingsNavigation from '../components/SettingsNavigation';
import updateTaskByName from '../api/actions/updateTaskByName';
import queueBackup from '../api/actions/queueBackup';
import restoreBackup from '../api/actions/restoreBackup';
import LoadError from '../components/LoadError';
import Notifications from '../components/Notifications';
import queueStartFilesystemRescan from '../api/actions/queueStartFilesystemRescan';
import queueManualImport from '../api/actions/queueManualImport';
import SnapshotSettings from '../components/settings/SnapshotSettings';
import SettingsSection from '../components/settings/SettingsSection';
import { SettingRow } from '../components/settings/SettingField';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import DataTable from '../components/ux/DataTable';
import attempt from '../functions/attempt';
import useLoad from '../functions/useLoad';
import humanFileSize from '../functions/humanFileSize';
import { FileSizeUnits } from '../api/actions/updateUserConfig';
import { useUserConfigStore } from '../stores/UserConfigStore';

type Backup = BackupListType[number];
type Job = 'import' | 'embed' | 'emby' | 'backup' | 'restore' | 'rescan';

type OptionsProps = {
  preferLocal: boolean;
  onPreferLocal: (value: boolean) => void;
  ignoreErrors: boolean;
  onIgnoreErrors: (value: boolean) => void;
  /** further options */
  children?: ReactNode;
};

/** where the details of files come from, for the import and the rescan */
const FileOptions = ({
  preferLocal,
  onPreferLocal,
  ignoreErrors,
  onIgnoreErrors,
  children,
}: OptionsProps) => (
  <fieldset className="ux-options">
    <legend>Options</legend>
    <label>
      <input
        type="checkbox"
        checked={preferLocal}
        onChange={event => onPreferLocal(event.target.checked)}
      />{' '}
      Use the details inside the files before asking YouTube
    </label>
    <label>
      <input
        type="checkbox"
        checked={ignoreErrors}
        onChange={event => onIgnoreErrors(event.target.checked)}
      />{' '}
      Go on when a video’s details can’t be found
    </label>
    {children}
  </fieldset>
);

const loadBackups = async () => (await loadBackupList()).data;

const SettingsMaintenance = () => {
  const { userConfig } = useUserConfigStore();
  const [started, setStarted] = useState<Partial<Record<Job, boolean>>>({});
  const [rescanIgnoreErrors, setRescanIgnoreErrors] = useState(false);
  const [allowLargeRemoval, setAllowLargeRemoval] = useState(false);
  const [rescanPreferLocal, setRescanPreferLocal] = useState(false);
  const [manualPreferLocal, setManualPreferLocal] = useState(false);
  const [manualIgnoreErrors, setManualIgnoreErrors] = useState(false);
  const { data: backups, error: backupsError, reload: reloadBackups } = useLoad(loadBackups);
  const [restore, setRestore] = useState<Backup | null>(null);
  const [confirmRescan, setConfirmRescan] = useState(false);

  /** run it, then show it as started until the notifications say it's done */
  const start = async (job: Job, action: () => Promise<unknown>) => {
    await action();
    setStarted(current => ({ ...current, [job]: true }));
  };

  const jobButton = (job: Job, label: string, action: () => Promise<unknown>) => (
    <button type="button" disabled={started[job]} onClick={() => attempt(() => start(job, action))}>
      {started[job] ? 'Started' : label}
    </button>
  );

  return (
    <>
      <title>TA | Maintenance</title>
      <div className="boxed-content readable">
        <SettingsNavigation />
        <div className="title-bar">
          <h1>Maintenance</h1>
          <p className="ux-help">Each of these runs in the background; progress shows here.</p>
        </div>
        <Notifications
          pageName={'all'}
          update={Object.values(started).some(Boolean)}
          setShouldRefresh={isDone => {
            if (!isDone) return;
            setStarted({});
            reloadBackups();
          }}
        />

        <SettingsSection id="repairs" title="Maintenance">
          <SettingRow
            label="Write metadata into video files"
            help="Puts the title, description and other details into each file as mp4 tags."
          >
            {jobButton('embed', 'Write metadata', () => updateTaskByName('resync_metadata'))}
          </SettingRow>
          <SettingRow
            label="Rewrite the Emby library"
            help="Writes the episode files, thumbnails and links Emby reads. Runs on its own after downloads when TA_EMBY_ROOT is set; only changed files are written."
          >
            {jobButton('emby', 'Rewrite the library', () => updateTaskByName('emby_sync'))}
          </SettingRow>
        </SettingsSection>

        <SettingsSection id="import" title="Import">
          <SettingRow
            label="Import video files"
            help={
              <>
                Put the files in the <code>cache/import</code> folder first, named as the{' '}
                <a
                  href="https://docs.tubearchivist.com/settings/actions/#manual-media-files-import"
                  target="_blank"
                  rel="noreferrer"
                >
                  user guide
                </a>{' '}
                describes.
              </>
            }
          >
            <FileOptions
              preferLocal={manualPreferLocal}
              onPreferLocal={setManualPreferLocal}
              ignoreErrors={manualIgnoreErrors}
              onIgnoreErrors={setManualIgnoreErrors}
            />
            {jobButton('import', 'Start import', () =>
              queueManualImport(manualIgnoreErrors, manualPreferLocal),
            )}
          </SettingRow>
        </SettingsSection>

        <SnapshotSettings />

        <SettingsSection id="backups" title="Zip file backups">
          <SettingRow
            label="Back up to a zip file"
            help={
              <>
                Stored in <code>cache/backup</code>. Slow for large archives, and changes made
                meanwhile can be missed, so prefer snapshots and run nothing else at the same time.
              </>
            }
          >
            {jobButton('backup', 'Start backup', queueBackup)}
          </SettingRow>
        </SettingsSection>

        <section className="ux-settings-section danger-area" aria-labelledby="danger-title">
          <h2 id="danger-title">Danger area</h2>
          <p className="ux-help">
            These replace or remove what TA knows. Both ask before they run.
          </p>
          <SettingRow
            label="Match the archive to the files on disk"
            help={
              <>
                Adds files TA doesn’t know, and{' '}
                <strong>forgets every video whose file is missing</strong>. Check first that the
                media folder is mounted.
              </>
            }
          >
            <FileOptions
              preferLocal={rescanPreferLocal}
              onPreferLocal={setRescanPreferLocal}
              ignoreErrors={rescanIgnoreErrors}
              onIgnoreErrors={setRescanIgnoreErrors}
            >
              <label>
                <input
                  type="checkbox"
                  checked={allowLargeRemoval}
                  aria-describedby="large-removal-help"
                  onChange={event => setAllowLargeRemoval(event.target.checked)}
                />{' '}
                Allow removing many videos
              </label>
              <p id="large-removal-help" className="ux-help">
                Normally a rescan stops when many files are missing, because the folder is probably
                not connected.
              </p>
            </FileOptions>
            <button
              type="button"
              className="danger-button"
              disabled={started.rescan}
              onClick={() => setConfirmRescan(true)}
            >
              {started.rescan ? 'Started' : 'Rescan the files…'}
            </button>
          </SettingRow>
          <SettingRow
            label="Restore from a zip file"
            help="Replaces everything TA knows with what’s in the backup."
          >
            {started.restore && <p role="status">Restoring from the backup…</p>}
            <LoadError error={backupsError} retry={reloadBackups} />
            {!started.restore && backups?.length === 0 && (
              <p className="ux-muted">No backups found.</p>
            )}
            {!started.restore && backups && backups.length > 0 && (
              <DataTable
                caption="Backups"
                rows={backups}
                rowKey={backup => backup.filename}
                columns={[
                  { key: 'time', header: 'Made', render: backup => backup.timestamp },
                  {
                    key: 'reason',
                    header: 'Kind',
                    render: backup => backup.reason || <span className="ux-muted">–</span>,
                  },
                  {
                    key: 'size',
                    header: 'Size',
                    className: 'ux-num',
                    render: backup =>
                      humanFileSize(
                        backup.file_size,
                        userConfig.file_size_unit === FileSizeUnits.Metric,
                      ),
                  },
                  {
                    key: 'restore',
                    header: 'Actions',
                    render: backup => (
                      <button
                        type="button"
                        className="ux-row-button danger"
                        aria-label={`Restore ${backup.filename}`}
                        title={backup.filename}
                        onClick={() => setRestore(backup)}
                      >
                        Restore…
                      </button>
                    ),
                  },
                ]}
              />
            )}
          </SettingRow>
        </section>
      </div>

      {restore && (
        <ConfirmDialog
          title="Replace the database with this backup?"
          onClose={() => setRestore(null)}
          choices={[
            {
              label: 'Replace the database',
              danger: true,
              run: () => start('restore', () => restoreBackup(restore.filename)),
            },
          ]}
        >
          <p>
            <code>{restore.filename}</code>
          </p>
          <p>
            Everything recorded since <strong>{restore.timestamp}</strong> is lost: new videos,
            watched marks, playlists and settings. This can’t be undone.
          </p>
        </ConfirmDialog>
      )}
      {confirmRescan && (
        <ConfirmDialog
          title="Match the archive to the files on disk?"
          onClose={() => setConfirmRescan(false)}
          choices={[
            {
              label: 'Rescan the files',
              danger: true,
              run: () =>
                start('rescan', () =>
                  queueStartFilesystemRescan({
                    ignore_error: rescanIgnoreErrors,
                    prefer_local: rescanPreferLocal,
                    allow_large_removal: allowLargeRemoval,
                  }),
                ),
            },
          ]}
        >
          <p>
            Videos whose file isn’t found are removed from the archive, with their watched marks and
            comments.{' '}
            {allowLargeRemoval ? (
              <>
                If the media folder isn’t mounted, that is <strong>all of them</strong>.
              </>
            ) : (
              'If many files are missing, nothing is removed.'
            )}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default SettingsMaintenance;
