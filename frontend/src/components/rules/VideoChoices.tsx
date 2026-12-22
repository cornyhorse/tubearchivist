import { useCallback, useState } from 'react';
import {
  clearVideoNumbering,
  clearVideoOverride,
  getEffectiveRule,
  getVideoNumbering,
  setVideoNumbering,
  setVideoOverride,
  VideoNumber,
} from '../../api/ux/client';
import { ApiError } from '../../functions/APIClient';
import attempt from '../../functions/attempt';
import errorText from '../../functions/errorText';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';

type EditState = { key: string; season: string; episode: string; error?: string };

/** a video's download choice and its Emby episode numbers, editable by hand */
const VideoChoices = ({ youtubeId }: { youtubeId: string }) => {
  const [edit, setEdit] = useState<EditState | null>(null);

  const {
    data: effective,
    error,
    reload,
  } = useLoad(
    useCallback(async () => (await getEffectiveRule({ video: youtubeId })).data, [youtubeId]),
    { key: youtubeId },
  );
  const {
    data: numbers = [],
    error: numbersError,
    reload: reloadNumbers,
  } = useLoad(
    useCallback(async () => (await getVideoNumbering(youtubeId)).data?.data ?? [], [youtubeId]),
    { key: youtubeId },
  );

  if (!effective) return <LoadError error={error} retry={reload} />;

  const override = effective.override;
  const choose = (choice: 'download' | 'ignore' | null) =>
    attempt(async () => {
      await (choice === null ? clearVideoOverride(youtubeId) : setVideoOverride(youtubeId, choice));
      reload();
    });

  const saveNumber = async (row: VideoNumber) => {
    if (!edit) return;
    try {
      await setVideoNumbering(youtubeId, {
        series_kind: row.series_kind,
        series_id: row.series_id,
        season: Number(edit.season),
        episode: Number(edit.episode),
      });
      setEdit(null);
      reloadNumbers();
    } catch (failure) {
      const taken = (failure as ApiError).status === 409;
      setEdit({
        ...edit,
        error: taken ? 'Another episode already has that number.' : errorText(failure),
      });
    }
  };

  return (
    <div className="ux-panel ux-video-choices">
      <h2>Downloads and Emby</h2>
      <p>
        {override === 'download' && 'You chose to always download this video.'}
        {override === 'ignore' && 'You chose to always ignore this video.'}
        {!override &&
          (effective.source
            ? `Decided by the ${effective.source.scope} rule: ${effective.source.summary}.`
            : 'No rule applies; it downloads.')}
      </p>
      <div className="button-box">
        {override !== 'download' && (
          <button
            type="button"
            title="Download it whatever the rules say"
            onClick={() => choose('download')}
          >
            Download anyway
          </button>
        )}
        {override !== 'ignore' && (
          <button
            type="button"
            title="Never download it again, whatever the rules say"
            onClick={() => choose('ignore')}
          >
            Always ignore
          </button>
        )}
        {override && (
          <button type="button" className="ux-link-button" onClick={() => choose(null)}>
            Let the rules decide
          </button>
        )}
      </div>

      <LoadError error={numbersError} retry={reloadNumbers} />
      {numbers.length > 0 && (
        <table className="ux-table ux-compact">
          <caption>Episode numbers in Emby</caption>
          <thead>
            <tr>
              <th scope="col">Series</th>
              <th scope="col">Episode</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {numbers.map(row => {
              const key = `${row.series_kind}:${row.series_id}`;
              const editing = edit?.key === key;
              return (
                <tr key={key}>
                  <td>
                    {row.series_title} <span className="ux-muted">({row.series_kind})</span>
                  </td>
                  <td>
                    {editing ? (
                      <form
                        className="ux-inline-form"
                        onSubmit={event => {
                          event.preventDefault();
                          saveNumber(row);
                        }}
                      >
                        <label>
                          Season{' '}
                          <input
                            type="number"
                            min={0}
                            value={edit.season}
                            onChange={event => setEdit({ ...edit, season: event.target.value })}
                          />
                        </label>
                        <label>
                          Episode{' '}
                          <input
                            type="number"
                            min={0}
                            value={edit.episode}
                            onChange={event => setEdit({ ...edit, episode: event.target.value })}
                          />
                        </label>
                        <button type="submit">Save</button>
                        <button
                          type="button"
                          className="ux-link-button"
                          onClick={() => setEdit(null)}
                        >
                          Cancel
                        </button>
                        {edit.error && <span className="ux-failed">{edit.error}</span>}
                      </form>
                    ) : (
                      <>
                        <code>{row.name}</code>
                        {row.manual && <span className="ux-badge numbering">set by hand</span>}
                      </>
                    )}
                  </td>
                  <td>
                    {!editing && (
                      <div className="ux-row-actions">
                        <button
                          type="button"
                          className="ux-row-button"
                          title="Set the season and episode yourself; frozen schemes keep it"
                          onClick={() =>
                            setEdit({
                              key,
                              season: String(row.season),
                              episode: String(row.episode),
                            })
                          }
                        >
                          Set number…
                        </button>
                        {row.manual && (
                          <button
                            type="button"
                            className="ux-row-button"
                            title="Go back to the number the scheme gives"
                            onClick={() =>
                              attempt(async () => {
                                await clearVideoNumbering(
                                  youtubeId,
                                  row.series_kind,
                                  row.series_id,
                                );
                                reloadNumbers();
                              })
                            }
                          >
                            Automatic
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};

export default VideoChoices;
