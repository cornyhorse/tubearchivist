import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import deleteVideo from '../api/actions/deleteVideo';
import queueReindex from '../api/actions/queueReindex';
import updateCustomPlaylist from '../api/actions/updateCustomPlaylist';
import updateDownloadQueueStatusById from '../api/actions/updateDownloadQueueStatusById';
import updateWatchedState from '../api/actions/updateWatchedState';
import { PlaylistType } from '../api/loader/loadPlaylistById';
import getApiUrl from '../configuration/getApiUrl';
import Routes from '../configuration/routes/RouteList';
import apiFailure from '../functions/apiFailure';
import useIsAdmin from '../functions/useIsAdmin';
import { VideoType } from '../pages/Home';
import ConfirmDialog from './ux/ConfirmDialog';
import Icon from './ux/Icon';
import Menu, { MenuItem } from './ux/Menu';
import WatchedCheckBox from './WatchedCheckBox';

const isInPlaylist = (videoId: string, playlist: PlaylistType) =>
  playlist.playlist_entries.some(entry => entry.youtube_id === videoId);

type VideoActionsProps = {
  video: VideoType;
  customPlaylists: PlaylistType[] | undefined;
  onChanged: () => void;
};

/** the one row of actions under a video's title */
const VideoActions = ({ video, customPlaylists, onChanged }: VideoActionsProps) => {
  const isAdmin = useIsAdmin();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState('');
  const [deletedNotIgnored, setDeletedNotIgnored] = useState(false);

  const videoId = video.youtube_id;
  const archived = video.source === 'archive';
  const toChannel = () => navigate(Routes.Channel(video.channel.channel_id));

  return (
    <>
      <div className="video-actions">
        <WatchedCheckBox
          watched={video.player.watched}
          title={video.title}
          onClick={status => updateWatchedState({ id: videoId, is_watched: status })}
          onDone={onChanged}
        />
        {isAdmin && (
          <Menu label="Add to playlist" text="Add to playlist" icon="playlists">
            {() => (
              <>
                {customPlaylists?.map(playlist => {
                  const included = isInPlaylist(videoId, playlist);
                  return (
                    <label key={playlist.playlist_id} className="ux-menu-item">
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={async () => {
                          await updateCustomPlaylist(
                            included ? 'remove' : 'create',
                            playlist.playlist_id,
                            videoId,
                          );
                          onChanged();
                        }}
                      />
                      <span>{playlist.playlist_name}</span>
                    </label>
                  );
                })}
                {!customPlaylists?.length && (
                  <p className="ux-menu-heading">You have no playlists of your own yet.</p>
                )}
                <Link to={Routes.Playlists} className="ux-menu-item">
                  Create a playlist
                </Link>
              </>
            )}
          </Menu>
        )}
        <a className="button-link" download="" href={`${getApiUrl()}${video.media_url}`}>
          <Icon name="download" size={18} />
          <span>Download file</span>
        </a>
        {(isAdmin || !archived) && (
          <Menu label="More actions" text="More">
            {close => (
              <>
                {!archived && video.active && (
                  <a
                    className="ux-menu-item"
                    href={`https://www.youtube.com/watch?v=${videoId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={close}
                  >
                    Open on YouTube
                  </a>
                )}
                {!archived && !video.active && (
                  <p className="ux-menu-heading">No longer on YouTube</p>
                )}
                {isAdmin && !archived && (
                  <MenuItem
                    title="Read the title, description and counts from YouTube again"
                    onClick={async () => {
                      close();
                      await queueReindex([videoId], 'video');
                      setMessage('Refreshing the metadata from YouTube.');
                    }}
                  >
                    Refresh metadata
                  </MenuItem>
                )}
                {isAdmin && (
                  <MenuItem
                    danger
                    onClick={() => {
                      close();
                      setConfirmDelete(true);
                    }}
                  >
                    Delete video…
                  </MenuItem>
                )}
              </>
            )}
          </Menu>
        )}
      </div>
      {message && (
        <p className="ux-toast" role="status">
          {message}
        </p>
      )}
      {deletedNotIgnored && (
        <p className="ux-error-text" role="alert">
          The video is deleted, but it isn’t set to be ignored, so a later check can download it
          again. Ignore it on Found videos if it turns up.
        </p>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete this video?"
          onClose={() => setConfirmDelete(false)}
          choices={[
            {
              label: 'Delete video',
              danger: true,
              run: async () => {
                const result = await deleteVideo(videoId);
                if (apiFailure(result) === null) toChannel();
                return result;
              },
            },
            {
              label: 'Delete and never download again',
              danger: true,
              run: async () => {
                // deleted first: a video that is still in the archive can't be ignored
                const result = await deleteVideo(videoId);
                if (apiFailure(result) !== null) return result;
                const problem = await updateDownloadQueueStatusById(videoId, 'ignore-force').then(
                  apiFailure,
                  () => 'it couldn’t be reached',
                );
                if (problem !== null) {
                  setDeletedNotIgnored(true);
                  return;
                }
                toChannel();
              },
            },
          ]}
        >
          <p>
            <strong>{video.title}</strong> and its file are removed from the archive. A later check
            can download it again unless you choose never to.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default VideoActions;
