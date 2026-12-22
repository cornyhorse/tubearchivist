import iconRescan from '/img/icon-rescan.svg';
import iconDownload from '/img/icon-download.svg';
import iconAdd from '/img/icon-add.svg';
import { CSSProperties, useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { ConfigType } from './Home';
import loadDownloadQueue from '../api/loader/loadDownloadQueue';
import { OutletContextType } from './Base';
import Pagination, { PaginationType } from '../components/Pagination';
import updateDownloadQueue from '../api/actions/updateDownloadQueue';
import updateTaskByName from '../api/actions/updateTaskByName';
import Notifications from '../components/Notifications';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import Button from '../components/Button';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import Modal from '../components/ux/Modal';
import { SearchBox, Tabs, ToolbarButton, ViewToggle } from '../components/ux/Controls';
import DownloadListItem from '../components/DownloadListItem';
import LoadingIndicator from '../components/LoadingIndicator';
import loadDownloadAggs, { DownloadAggsType } from '../api/loader/loadDownloadAggs';
import { useUserConfigStore } from '../stores/UserConfigStore';
import updateUserConfig, { UserConfigType } from '../api/actions/updateUserConfig';
import { ApiResponseType } from '../functions/APIClient';
import { BulkFilter } from '../functions/bulkFilter';
import deleteDownloadQueueByFilter from '../api/actions/deleteDownloadQueueByFilter';
import updateDownloadQueueByFilter, {
  DownloadQueueStatus,
} from '../api/actions/updateDownloadQueueByFilter';

type Download = {
  auto_start: boolean;
  channel_id: string;
  channel_indexed: boolean;
  channel_name: string;
  duration: string;
  message?: string;
  ignore_reason?: string | null;
  duration_seconds?: number | null;
  published: string | null;
  status: string;
  timestamp: number | null;
  title: string;
  vid_thumb_url: string;
  vid_type: string;
  youtube_id: string;
  _index: string;
  _score: number;
};

export type DownloadResponseType = {
  data?: Download[];
  config?: ConfigType;
  paginate?: PaginationType;
};

type BulkAction = {
  label: string;
  /** a status to set, or forget to remove them from the list */
  status: DownloadQueueStatus | 'forget';
  effect: string;
  danger?: boolean;
  /** applies to the failed ones only, so the number of matches would mislead */
  failedOnly?: boolean;
};

const FORGET: BulkAction = {
  label: 'Forget',
  status: 'forget',
  effect:
    'They leave this list. Nothing on disk is deleted, and a later check may find them again.',
  danger: true,
};

const BULK_ACTIONS: Record<'pending' | 'ignore', BulkAction[]> = {
  pending: [
    {
      label: 'Download now',
      status: 'priority',
      effect: 'They move to the front and start downloading.',
    },
    {
      label: 'Try failed again',
      status: 'clear_error',
      effect: 'Only the ones with an error change: it is cleared, so they download again.',
      failedOnly: true,
    },
    { label: 'Ignore', status: 'ignore', effect: 'They are set aside and won’t download.' },
    FORGET,
  ],
  ignore: [
    {
      label: 'Stop ignoring',
      status: 'pending',
      effect: 'They go back to waiting, so they download with the next run.',
    },
    FORGET,
  ],
};

/** the server counts up to this many */
const MAX_COUNT = 10000;

/** the list for servers without the found videos API; FoundVideos falls back to it */
const Download = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { userConfig, setUserConfig } = useUserConfigStore();
  const { currentPage, setCurrentPage } = useOutletContext() as OutletContextType;

  const channelFilter = searchParams.get('channel');
  const ignoredParam = searchParams.get('ignored');
  const typeFilter = searchParams.get('vid-type');
  const errorFilter = searchParams.get('error');

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [showHiddenForm, setShowHiddenForm] = useState(false);
  const [addAsAutoStart, setAddAsAutoStart] = useState(false);
  const [addAsFlat, setAddAsFlat] = useState(false);
  const [addAsForce, setAddAsForce] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [confirm, setConfirm] = useState<BulkAction | null>(null);
  const [downloadPending, setDownloadPending] = useState(false);
  const [rescanPending, setRescanPending] = useState(false);
  const [lastVideoCount, setLastVideoCount] = useState(0);
  const [downloadQueueText, setDownloadQueueText] = useState('');

  const [downloadResponse, setDownloadResponse] = useState<ApiResponseType<DownloadResponseType>>();
  const [downloadAggsResponse, setDownloadAggsResponse] =
    useState<ApiResponseType<DownloadAggsType>>();

  const downloadList = downloadResponse?.data?.data;
  const pagination = downloadResponse?.data?.paginate;
  const channelAggsList = downloadAggsResponse?.data?.buckets;

  const count = pagination?.total_hits ?? 0;
  const countText = `${count.toLocaleString()}${count === MAX_COUNT ? '+' : ''}`;
  const videos = `${countText} video${count === 1 ? '' : 's'}`;

  const viewStyle = userConfig.view_style_downloads === 'grid' ? 'grid' : 'list';
  const showIgnored =
    ignoredParam !== null ? ignoredParam === 'true' : userConfig.show_ignored_only;
  const status = showIgnored ? 'ignore' : 'pending';

  const bulkFilter: BulkFilter = {
    filter: status,
    channel: channelFilter,
    vid_type: typeFilter,
    error: errorFilter,
    q: searchInput,
  };

  const handleUserConfigUpdate = async (config: Partial<UserConfigType>) => {
    const { data } = await updateUserConfig(config);
    if (data) setUserConfig(data);
  };

  const refreshDownloadQueue = () => {
    setRefreshNonce(current => current + 1);
  };

  const setParam = (key: string, value: string) => {
    setSearchParams(params => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      // in the same change: a second one would start from the old address and undo this
      next.delete('page');
      return next;
    });
  };

  useEffect(() => {
    let current = true;
    (async () => {
      const response = await loadDownloadQueue(
        currentPage,
        channelFilter,
        typeFilter,
        errorFilter,
        showIgnored,
        searchInput,
      );
      // an answer to older filters must not replace a newer one
      if (!current) return;
      setLastVideoCount(response.data?.paginate?.total_hits ?? 0);
      setDownloadResponse(response);
    })();
    return () => {
      current = false;
    };
  }, [channelFilter, typeFilter, errorFilter, currentPage, showIgnored, searchInput, refreshNonce]);

  useEffect(() => {
    (async () => {
      setDownloadAggsResponse(await loadDownloadAggs(showIgnored));
    })();
  }, [lastVideoCount, showIgnored]);

  const runBulk = async (action: BulkAction) => {
    const result =
      action.status === 'forget'
        ? await deleteDownloadQueueByFilter(bulkFilter)
        : await updateDownloadQueueByFilter(bulkFilter, action.status);
    refreshDownloadQueue();
    return result;
  };

  return (
    <>
      <title>TA | Downloads</title>
      <ScrollToTopOnNavigate />
      <div className="boxed-content">
        <div className="title-split">
          <div className="title-bar">
            <h1>Downloads</h1>
          </div>
          <div className="ux-toolbar" role="toolbar" aria-label="Download actions">
            <ToolbarButton
              label="Check channels for new videos"
              help="Queues a check of every subscribed channel and playlist. Found videos appear here, and the ones your rules allow start downloading as they're found."
              icon={iconRescan}
              busy={rescanPending}
              onClick={async () => {
                setRescanPending(true);
                await updateTaskByName('update_subscribed');
              }}
            />
            <ToolbarButton
              label="Download all allowed"
              help="Queues downloads for every found video that isn't ignored."
              icon={iconDownload}
              busy={downloadPending}
              onClick={async () => {
                setDownloadPending(true);
                await updateTaskByName('download_pending');
              }}
            />
            <ToolbarButton
              label="Add…"
              help="Paste a video, channel or playlist link."
              icon={iconAdd}
              primary
              onClick={() => setShowHiddenForm(true)}
            />
          </div>
        </div>
        <Notifications
          pageName="download"
          update={rescanPending || downloadPending}
          setShouldRefresh={isDone => {
            if (!isDone) {
              setRescanPending(false);
              setDownloadPending(false);
              refreshDownloadQueue();
            }
          }}
        />

        {showHiddenForm && (
          <Modal title="Add videos" onClose={() => setShowHiddenForm(false)}>
            <label htmlFor="add-to-queue">
              One link or ID per line: a video, a channel or a playlist. A channel or playlist adds
              all of its videos.
            </label>
            <textarea
              id="add-to-queue"
              value={downloadQueueText}
              onChange={e => setDownloadQueueText(e.target.value)}
              rows={4}
              placeholder="https://www.youtube.com/watch?v=…"
            />
            <fieldset className="ux-options">
              <legend>Options</legend>
              <label title="Adds the videos without fetching their details first. Details are fetched when they download.">
                <input
                  type="checkbox"
                  checked={addAsFlat}
                  onChange={() => setAddAsFlat(!addAsFlat)}
                />{' '}
                Add quickly (fetch details later)
              </label>
              <label title="Downloads the videos again even if they are already in the archive.">
                <input
                  type="checkbox"
                  checked={addAsForce}
                  onChange={() => setAddAsForce(!addAsForce)}
                />{' '}
                Download again if already downloaded
              </label>
              <label title="Starts downloading these straight away, ahead of other found videos.">
                <input
                  type="checkbox"
                  checked={addAsAutoStart}
                  onChange={() => setAddAsAutoStart(!addAsAutoStart)}
                />{' '}
                Start downloading now
              </label>
            </fieldset>
            <div className="button-box">
              <Button
                label="Add"
                onClick={async () => {
                  if (downloadQueueText.trim()) {
                    await updateDownloadQueue({
                      youtubeIdStrings: downloadQueueText,
                      autostart: addAsAutoStart,
                      flat: addAsFlat,
                      force: addAsForce,
                    });
                    setDownloadQueueText('');
                    refreshDownloadQueue();
                    setShowHiddenForm(false);
                  }
                }}
              />
            </div>
          </Modal>
        )}

        <Tabs
          label="Downloads"
          value={status}
          onChange={value => {
            handleUserConfigUpdate({ show_ignored_only: value === 'ignore' });
            setParam('ignored', String(value === 'ignore'));
          }}
          tabs={[
            { value: 'pending', label: 'Waiting', count: showIgnored ? undefined : count },
            { value: 'ignore', label: 'Ignored', count: showIgnored ? count : undefined },
          ]}
        />

        <div className="ux-filterbar">
          <SearchBox
            label="Search found videos"
            placeholder="Search by title…"
            value={searchInput}
            onChange={value => {
              setSearchInput(value);
              setCurrentPage(0);
            }}
          />
          {channelAggsList && channelAggsList.length > 0 && (
            <select
              aria-label="Channel"
              value={channelFilter ?? ''}
              onChange={event => setParam('channel', event.target.value)}
            >
              <option value="">All channels</option>
              {channelAggsList.map(channel => {
                const [name, id] = channel.key;
                return (
                  <option key={id} value={id}>
                    {name} ({channel.doc_count})
                  </option>
                );
              })}
            </select>
          )}
          <select
            aria-label="Type"
            value={typeFilter ?? ''}
            onChange={event => setParam('vid-type', event.target.value)}
          >
            <option value="">Any type</option>
            <option value="videos">Videos</option>
            <option value="streams">Livestreams</option>
            <option value="shorts">Shorts</option>
          </select>
          <select
            aria-label="Errors"
            value={errorFilter ?? ''}
            onChange={event => setParam('error', event.target.value)}
          >
            <option value="">With or without an error</option>
            <option value="true">Has an error</option>
            <option value="false">No error</option>
          </select>
          <ViewToggle
            views={['grid', 'list']}
            value={viewStyle}
            onChange={view => handleUserConfigUpdate({ view_style_downloads: view })}
          />
        </div>

        {count > 0 && (
          <div className="ux-toolbar" role="group" aria-label="Actions on all matching videos">
            <span className="ux-muted">All {videos} matching:</span>
            {BULK_ACTIONS[status].map(action => (
              <button key={action.status} type="button" onClick={() => setConfirm(action)}>
                {action.label}…
              </button>
            ))}
          </div>
        )}

        {downloadList === undefined && <LoadingIndicator />}
        {downloadList?.length === 0 && <p className="ux-empty-state">No videos match.</p>}
        <div
          className={`video-list ${viewStyle}`}
          style={{ '--per-row': userConfig.grid_items || 3 } as CSSProperties}
        >
          {downloadList?.map(download => (
            <DownloadListItem
              key={`${download.channel_id}_${download.timestamp}_${download.youtube_id}`}
              download={download}
              setRefresh={refreshDownloadQueue}
            />
          ))}
        </div>
        {pagination && <Pagination pagination={pagination} setPage={setCurrentPage} />}
      </div>

      {confirm && (
        <ConfirmDialog
          title={confirm.failedOnly ? `${confirm.label}?` : `${confirm.label}: ${videos}?`}
          onClose={() => setConfirm(null)}
          choices={[
            {
              label: confirm.failedOnly ? confirm.label : `${confirm.label}: ${videos}`,
              danger: confirm.danger,
              run: () => runBulk(confirm),
            },
          ]}
        >
          <p>This applies to every video the filters match, on all pages. {confirm.effect}</p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default Download;
