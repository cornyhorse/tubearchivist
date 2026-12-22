import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { ViewStyleNamesType, ViewStylesType } from '../configuration/constants/ViewStyle';
import updateUserConfig, { UserConfigType } from '../api/actions/updateUserConfig';
import {
  SortByEnum,
  SortByType,
  SortOrderEnum,
  SortOrderType,
  VideoTypes,
} from '../api/loader/loadVideoListByPage';
import { useFilterBarTempConf } from '../stores/FilterbarTempConf';
import { useVideoSelectionStore } from '../stores/VideoSelectionStore';
import updateDownloadQueue from '../api/actions/updateDownloadQueue';
import { HideWatchedType } from '../configuration/constants/HideWatched';
import queueReindex from '../api/actions/queueReindex';
import { ChannelOutletContextType } from '../pages/ChannelBase';
import attempt from '../functions/attempt';
import useIsAdmin from '../functions/useIsAdmin';
import { ViewToggle } from './ux/Controls';
import ConfirmDialog from './ux/ConfirmDialog';
import Icon from './ux/Icon';

type FilterbarProps = {
  viewStyle: ViewStyleNamesType;
  hideWatched: HideWatchedType;
  showSort?: boolean;
  showTypeFilter?: boolean;
};

const TYPE_LABELS: Record<string, string> = {
  videos: 'Videos',
  streams: 'Livestreams',
  shorts: 'Shorts',
};

/** what the two sort orders mean: [descending, ascending] */
const orderLabels = (sort: SortByType): [string, string] => {
  if (sort === 'published' || sort === 'downloaded') return ['Newest first', 'Oldest first'];
  if (sort === 'duration') return ['Longest first', 'Shortest first'];
  if (sort === 'views' || sort === 'likes') return ['Most first', 'Fewest first'];
  return ['Largest first', 'Smallest first'];
};

/** what the server accepts */
const PER_ROW = [3, 4, 5, 6, 7];

const HEIGHTS = [2160, 1440, 1080, 720, 480, 360];

/** toolbar above a list of videos: filters, sort, view and selecting several */
const Filterbar = ({
  viewStyle,
  hideWatched,
  showSort = true,
  showTypeFilter = false,
}: FilterbarProps) => {
  const isAdmin = useIsAdmin();
  const { userConfig, setUserConfig } = useUserConfigStore();
  const { selectedVideoIds, clearSelected, showSelection, setShowSelection } =
    useVideoSelectionStore();
  const { filterHeight, setFilterHeight, showFilterItems, setShowFilterItems } =
    useFilterBarTempConf();
  const { setStartNotification } = useOutletContext() as ChannelOutletContextType;
  const [confirmRedownload, setConfirmRedownload] = useState(false);
  const [message, setMessage] = useState('');

  const watched = userConfig[hideWatched];
  const type = showTypeFilter ? userConfig.vid_type_filter : null;
  const count = selectedVideoIds.length;
  const videos = `${count} video${count === 1 ? '' : 's'}`;

  // a selection belongs to the list it was made in
  useEffect(
    () => () => {
      clearSelected();
      setShowSelection(false);
    },
    [clearSelected, setShowSelection],
  );

  const update = (config: Partial<UserConfigType>) =>
    attempt(async () => {
      const { data } = await updateUserConfig(config);
      if (data) setUserConfig(data);
    });

  const endSelection = () => {
    clearSelected();
    setShowSelection(false);
  };

  const active: { label: string; clear: () => void }[] = [];
  if (watched !== null && watched !== undefined) {
    active.push({
      label: watched ? 'Watched' : 'Not watched',
      clear: () => update({ [hideWatched]: null }),
    });
  }
  if (type) {
    active.push({
      label: TYPE_LABELS[type] ?? type,
      clear: () => update({ vid_type_filter: null }),
    });
  }
  if (filterHeight) {
    active.push({ label: `${filterHeight}p`, clear: () => setFilterHeight('') });
  }

  return (
    <>
      <div className="ux-filterbar video-toolbar">
        <button
          type="button"
          aria-expanded={showFilterItems}
          onClick={() => setShowFilterItems(!showFilterItems)}
        >
          <Icon name="rules" size={18} />
          <span>Filters</span>
        </button>
        {active.map(item => (
          <button
            key={item.label}
            type="button"
            className="ux-chip active-filter"
            aria-label={`Remove filter: ${item.label}`}
            onClick={item.clear}
          >
            <span>{item.label}</span>
            <Icon name="close" size={14} />
          </button>
        ))}
        <span className="toolbar-space" />
        {isAdmin && (
          <button
            type="button"
            aria-pressed={showSelection}
            onClick={() => (showSelection ? endSelection() : setShowSelection(true))}
          >
            <Icon name="select" size={18} />
            <span>Select</span>
          </button>
        )}
        {showSort && (
          <div className="ux-sort">
            <select
              aria-label="Sort by"
              value={userConfig.sort_by}
              onChange={event => update({ sort_by: event.target.value as SortByType })}
            >
              {Object.entries(SortByEnum).map(([label, value]) => (
                <option key={value} value={value}>
                  {label === 'Media Size' ? 'File size' : label}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort order"
              value={userConfig.sort_order}
              onChange={event => update({ sort_order: event.target.value as SortOrderType })}
            >
              <option value={SortOrderEnum.Desc}>{orderLabels(userConfig.sort_by)[0]}</option>
              <option value={SortOrderEnum.Asc}>{orderLabels(userConfig.sort_by)[1]}</option>
            </select>
          </div>
        )}
        {userConfig[viewStyle] === 'grid' && (
          <select
            className="cards-per-row"
            aria-label="Cards per row"
            value={userConfig.grid_items || 3}
            onChange={event => update({ grid_items: Number(event.target.value) })}
          >
            {PER_ROW.map(count => (
              <option key={count} value={count}>
                {count} per row
              </option>
            ))}
          </select>
        )}
        <ViewToggle
          views={['grid', 'list', 'table']}
          value={userConfig[viewStyle] as ViewStylesType}
          onChange={view => update({ [viewStyle]: view })}
        />
      </div>

      {showFilterItems && (
        <div className="ux-more-filters">
          <label>
            Watched{' '}
            <select
              value={watched === null || watched === undefined ? '' : String(watched)}
              onChange={event =>
                update({
                  [hideWatched]: event.target.value === '' ? null : event.target.value === 'true',
                })
              }
            >
              <option value="">All</option>
              <option value="false">Not watched</option>
              <option value="true">Watched</option>
            </select>
          </label>
          {showTypeFilter && (
            <label>
              Type{' '}
              <select
                value={userConfig.vid_type_filter ?? ''}
                onChange={event =>
                  update({ vid_type_filter: (event.target.value || null) as VideoTypes | null })
                }
              >
                <option value="">Any type</option>
                {Object.entries(TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Height in pixels{' '}
            <input
              type="number"
              min={0}
              list="video-heights"
              placeholder="Any"
              value={filterHeight}
              onChange={event => setFilterHeight(event.target.value)}
            />
          </label>
          <datalist id="video-heights">
            {HEIGHTS.map(height => (
              <option key={height} value={height} />
            ))}
          </datalist>
        </div>
      )}

      {showSelection && (
        <div className="ux-bulk-bar" role="region" aria-label="Actions on selected videos">
          <strong>{count === 0 ? 'Select videos below' : `${videos} selected`}</strong>
          {count > 0 && (
            <div className="ux-bulk-actions">
              <button
                type="button"
                title="Read titles, descriptions and counts from YouTube again"
                onClick={() =>
                  attempt(async () => {
                    await queueReindex(selectedVideoIds, 'video');
                    setStartNotification?.(true);
                    setMessage(`Refreshing the metadata of ${videos}.`);
                    endSelection();
                  })
                }
              >
                Refresh metadata of {count}
              </button>
              <button type="button" onClick={() => setConfirmRedownload(true)}>
                Download {count} again…
              </button>
            </div>
          )}
          <button type="button" className="ux-link-button" onClick={endSelection}>
            Done
          </button>
        </div>
      )}

      {message && (
        <p className="ux-toast" role="status">
          {message}{' '}
          <button type="button" className="ux-link-button" onClick={() => setMessage('')}>
            Dismiss
          </button>
        </p>
      )}

      {confirmRedownload && (
        <ConfirmDialog
          title={`Download ${videos} again?`}
          onClose={() => setConfirmRedownload(false)}
          choices={[
            {
              label: `Download ${videos} again`,
              run: async () => {
                await updateDownloadQueue({
                  youtubeIdStrings: selectedVideoIds.join(' '),
                  autostart: true,
                  force: true,
                });
                setMessage(`Downloading ${videos} again.`);
                endSelection();
              },
            },
          ]}
        >
          <p>
            The files are fetched from YouTube again and replace the ones on disk. Videos that are
            no longer on YouTube keep the file they have.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default Filterbar;
