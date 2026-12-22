import { useState } from 'react';
import loadSnapshots, { SnapshotType } from '../../api/loader/loadSnapshots';
import queueSnapshot from '../../api/actions/queueSnapshot';
import restoreSnapshot from '../../api/actions/restoreSnapshot';
import attempt from '../../functions/attempt';
import useAppSettings from '../../functions/useAppSettings';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';
import { SNAPSHOT_FIELDS } from '../../configuration/settingsFields';
import ConfirmDialog from '../ux/ConfirmDialog';
import SettingsSection from './SettingsSection';

const loadList = async () => (await loadSnapshots()).data;

/** database snapshots: the setting, "make one now", and restore */
const SnapshotSettings = () => {
  const { config, save, error, reload } = useAppSettings();
  const { data: snapshots, error: listError, reload: reloadList } = useLoad(loadList);
  const [visible, setVisible] = useState(10);
  const [queued, setQueued] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirm, setConfirm] = useState<SnapshotType | null>(null);

  const enabled = config?.application.enable_snapshot;
  const list = snapshots?.snapshots ?? [];

  return (
    <SettingsSection
      id="snapshots"
      title="Database snapshots"
      fields={SNAPSHOT_FIELDS}
      config={config}
      onSave={save}
    >
      <LoadError error={error} retry={reload} />
      {enabled && <LoadError error={listError} retry={reloadList} />}
      {enabled && snapshots && (
        <>
          <p className="ux-setting-effect">
            {snapshots.next_exec_str && `Next snapshot ${snapshots.next_exec_str}. `}
            Snapshots are kept for {snapshots.expire_after}.
          </p>
          <div className="button-box">
            <button
              type="button"
              disabled={queued}
              onClick={async () => {
                setQueued(true);
                if (!(await attempt(queueSnapshot))) setQueued(false);
              }}
            >
              {queued ? 'Snapshot started' : 'Make a snapshot now'}
            </button>
          </div>
          {restoring && <p role="status">Restoring the snapshot…</p>}
          {!restoring && list.length > 0 && (
            <table className="ux-table ux-compact">
              <caption className="sr-only">Snapshots</caption>
              <thead>
                <tr>
                  <th scope="col">Made</th>
                  <th scope="col">Took</th>
                  <th scope="col">State</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, visible).map(snapshot => (
                  <tr key={snapshot.id}>
                    <td>{snapshot.start_date}</td>
                    <td>{snapshot.duration_s} s</td>
                    <td>{snapshot.state}</td>
                    <td>
                      <button
                        type="button"
                        className="ux-row-button"
                        title="Replaces the current database with this snapshot"
                        onClick={() => setConfirm(snapshot)}
                      >
                        Restore…
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {visible < list.length && (
            <button type="button" onClick={() => setVisible(visible + 10)}>
              Show more
            </button>
          )}
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title="Replace the database?"
          onClose={() => setConfirm(null)}
          choices={[
            {
              label: 'Replace the database',
              danger: true,
              run: async () => {
                await restoreSnapshot(confirm.id);
                setRestoring(true);
              },
            },
          ]}
        >
          <p>
            Everything recorded since <strong>{confirm.start_date}</strong> is lost: new videos,
            watched marks, playlists and settings. This can’t be undone.
          </p>
        </ConfirmDialog>
      )}
    </SettingsSection>
  );
};

export default SnapshotSettings;
