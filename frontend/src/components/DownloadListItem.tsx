import { useState } from 'react';
import { Link } from 'react-router-dom';
import Download from '../pages/Download';
import Routes from '../configuration/routes/RouteList';
import formatDate from '../functions/formatDates';
import deleteDownloadById from '../api/actions/deleteDownloadById';
import updateDownloadQueueStatusById, {
  DownloadQueueStatus,
} from '../api/actions/updateDownloadQueueStatusById';
import { useUserConfigStore } from '../stores/UserConfigStore';
import VideoThumbnail from './VideoThumbail';

type DownloadListItemProps = {
  download: Download;
  setRefresh: () => void;
};

const DownloadListItem = ({ download, setRefresh }: DownloadListItemProps) => {
  const { userConfig } = useUserConfigStore();
  const viewStyle = userConfig.view_style_downloads === 'grid' ? 'grid' : 'list';
  const ignored = download.status === 'ignore';
  const [starting, setStarting] = useState(false);

  const setStatus = async (status: DownloadQueueStatus) => {
    await updateDownloadQueueStatusById(download.youtube_id, status);
    setRefresh();
  };

  return (
    <article className={`video-item ${viewStyle}`} id={`dl-${download.youtube_id}`}>
      <div className="video-thumb">
        <VideoThumbnail videoThumbUrl={download.vid_thumb_url} />
        <span className="ux-duration">{download.duration}</span>
      </div>

      <div className="video-text">
        <h3 className="video-title">
          <a
            href={`https://www.youtube.com/watch?v=${download.youtube_id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {download.title}
          </a>
        </h3>
        <p className="video-meta">
          {download.channel_indexed ? (
            <Link to={Routes.Channel(download.channel_id)}>{download.channel_name}</Link>
          ) : (
            <span>{download.channel_name}</span>
          )}
          {download.published && <span>{formatDate(download.published)}</span>}
          <span>{download.vid_type}</span>
          <span>{ignored ? 'ignored' : 'waiting'}</span>
          {download.auto_start && <span>starts by itself</span>}
        </p>
        {download.message && <p className="ux-error-text">Failed: {download.message}</p>}
        {download.ignore_reason && (
          <p className="ux-muted">Ignored by a rule: {download.ignore_reason}</p>
        )}
        <div className="ux-row-actions">
          {ignored ? (
            <button type="button" className="ux-row-button" onClick={() => setStatus('pending')}>
              Stop ignoring
            </button>
          ) : (
            <>
              <button
                type="button"
                className="ux-row-button"
                disabled={starting}
                onClick={async () => {
                  setStarting(true);
                  await setStatus('priority');
                }}
              >
                Download now
              </button>
              <button type="button" className="ux-row-button" onClick={() => setStatus('ignore')}>
                Ignore
              </button>
            </>
          )}
          {(ignored || download.message) && (
            <button
              type="button"
              className="ux-row-button"
              title="Remove from this list. A later check may find it again."
              onClick={async () => {
                await deleteDownloadById(download.youtube_id);
                setRefresh();
              }}
            >
              Forget
            </button>
          )}
        </div>
      </div>
    </article>
  );
};

export default DownloadListItem;
