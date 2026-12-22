import { Link, useSearchParams } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import { VideoType } from '../pages/Home';
import updateWatchedState from '../api/actions/updateWatchedState';
import updateCustomPlaylist from '../api/actions/updateCustomPlaylist';
import deleteVideoProgressById from '../api/actions/deleteVideoProgressById';
import attempt from '../functions/attempt';
import formatDate from '../functions/formatDates';
import VideoThumbnail from './VideoThumbnail';
import { ViewStylesType } from '../configuration/constants/ViewStyle';
import { useVideoSelectionStore } from '../stores/VideoSelectionStore';
import Icon from './ux/Icon';
import Menu, { MenuItem } from './ux/Menu';

type VideoListItemProps = {
  video: VideoType;
  viewStyle: ViewStylesType;
  playlistId?: string;
  showReorderButton?: boolean;
  allowInlinePlay?: boolean;
  refreshVideoList: (refresh: boolean) => void;
};

const MOVES = [
  ['top', 'Move to top'],
  ['up', 'Move up'],
  ['down', 'Move down'],
  ['bottom', 'Move to bottom'],
  ['remove', 'Remove from this playlist'],
] as const;

/** one video: thumbnail, title, channel and date; everything else is in its menu */
const VideoListItem = ({
  video,
  viewStyle,
  playlistId,
  showReorderButton = false,
  allowInlinePlay = true,
  refreshVideoList,
}: VideoListItemProps) => {
  const [, setSearchParams] = useSearchParams();
  const { selectedVideoIds, toggleVideoId, showSelection } = useVideoSelectionStore();

  if (!video) {
    return <p>No video found.</p>;
  }

  const { watched, progress, duration_str } = video.player;
  const page = Routes.Video(video.youtube_id);

  const playHere = (event: React.MouseEvent) => {
    if (!allowInlinePlay) return;
    // let the browser open a new tab or window when asked to
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setSearchParams(params => {
      const next = new URLSearchParams(params);
      next.set('videoId', video.youtube_id);
      return next;
    });
  };

  /** a menu item: do it, then show the list as it is now */
  const change = (action: () => Promise<unknown>) =>
    attempt(async () => {
      await action();
      refreshVideoList(true);
    });

  return (
    <article className={`video-item ${viewStyle} ${watched ? 'watched' : ''}`}>
      <div className="video-thumb">
        <Link
          to={page}
          onClick={playHere}
          aria-label={allowInlinePlay ? `Play ${video.title}` : video.title}
        >
          <VideoThumbnail videoThumbUrl={video.vid_thumb_url} />
          {allowInlinePlay && (
            <span className="video-play">
              <Icon name="play" size={28} />
            </span>
          )}
          {watched && <span className="video-seen">Watched</span>}
          {duration_str && <span className="ux-duration">{duration_str}</span>}
          {Number(progress) > 0 && (
            <span className="video-progress">
              <span style={{ width: `${progress}%` }} />
            </span>
          )}
        </Link>
        {showSelection && (
          <label className="video-select">
            <input
              type="checkbox"
              aria-label={`Select ${video.title}`}
              checked={selectedVideoIds.includes(video.youtube_id)}
              onChange={() => toggleVideoId(video.youtube_id)}
            />
          </label>
        )}
      </div>
      <div className="video-text">
        <h3 className="video-title">
          <Link to={page}>{video.title}</Link>
        </h3>
        <p className="video-meta">
          <Link to={Routes.Channel(video.channel.channel_id)}>{video.channel.channel_name}</Link>
          <span>{formatDate(video.published)}</span>
        </p>
      </div>
      <Menu label={`More actions for ${video.title}`} className="video-menu">
        {close => (
          <>
            <MenuItem
              icon="check"
              onClick={() => {
                close();
                change(() => updateWatchedState({ id: video.youtube_id, is_watched: !watched }));
              }}
            >
              {watched ? 'Mark as not watched' : 'Mark as watched'}
            </MenuItem>
            {Number(progress) > 0 && (
              <MenuItem
                icon="close"
                onClick={() => {
                  close();
                  change(() => deleteVideoProgressById(video.youtube_id));
                }}
              >
                Forget where I stopped
              </MenuItem>
            )}
            {showReorderButton &&
              playlistId !== undefined &&
              MOVES.map(([action, label]) => (
                <MenuItem
                  key={action}
                  onClick={() => {
                    close();
                    change(() => updateCustomPlaylist(action, playlistId, video.youtube_id));
                  }}
                >
                  {label}
                </MenuItem>
              ))}
          </>
        )}
      </Menu>
    </article>
  );
};

export default VideoListItem;
