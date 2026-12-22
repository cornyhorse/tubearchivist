import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import updatePlaylistSubscription from '../api/actions/updatePlaylistSubscription';
import PlaylistThumbnail from './PlaylistThumbnail';
import LoadingIndicator from './LoadingIndicator';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { PlaylistType } from '../api/loader/loadPlaylistById';
import attempt from '../functions/attempt';
import useIsAdmin from '../functions/useIsAdmin';

type PlaylistListProps = {
  playlistList: PlaylistType[] | undefined;
  setRefresh: (status: boolean) => void;
};

/** "12 of 30 videos, 4h 10m" */
const contents = (playlist: PlaylistType) => {
  const total = playlist.playlist_entries.length;
  const downloaded = playlist.playlist_entries.filter(entry => entry.downloaded).length;
  const videos =
    downloaded === total
      ? `${total} video${total === 1 ? '' : 's'}`
      : `${downloaded} of ${total} videos`;
  return playlist.playlist_duration_str ? `${videos}, ${playlist.playlist_duration_str}` : videos;
};

const PlaylistList = ({ playlistList, setRefresh }: PlaylistListProps) => {
  const isAdmin = useIsAdmin();
  const { userConfig } = useUserConfigStore();
  // lists have no table of their own here; the Playlists page draws it
  const viewStyle = userConfig.view_style_playlist === 'list' ? 'list' : 'grid';

  if (!playlistList) {
    return <LoadingIndicator />;
  }
  if (playlistList.length === 0) {
    return <p className="ux-empty-state">No playlists match.</p>;
  }

  return (
    <div className={`playlist-list ${viewStyle}`}>
      {playlistList.map(playlist => {
        const custom = playlist.playlist_type === 'custom';
        return (
          <article key={playlist.playlist_id} className="playlist-item">
            <Link
              to={Routes.Playlist(playlist.playlist_id)}
              className="playlist-thumbnail"
              tabIndex={-1}
              aria-hidden="true"
            >
              <PlaylistThumbnail playlistThumbnail={playlist.playlist_thumbnail} />
            </Link>
            <div className="playlist-text">
              <h3 className="video-title">
                <Link to={Routes.Playlist(playlist.playlist_id)}>{playlist.playlist_name}</Link>
              </h3>
              <p className="video-meta">
                {custom ? (
                  <span>Your playlist</span>
                ) : (
                  <Link to={Routes.Channel(playlist.playlist_channel_id)}>
                    {playlist.playlist_channel}
                  </Link>
                )}
                <span>{contents(playlist)}</span>
              </p>
            </div>
            {isAdmin && !custom && (
              <button
                type="button"
                className={playlist.playlist_subscribed ? '' : 'primary'}
                aria-label={`${playlist.playlist_subscribed ? 'Unsubscribe from' : 'Subscribe to'} ${playlist.playlist_name}`}
                onClick={() =>
                  attempt(async () => {
                    await updatePlaylistSubscription(
                      playlist.playlist_id,
                      !playlist.playlist_subscribed,
                    );
                    setRefresh(true);
                  })
                }
              >
                {playlist.playlist_subscribed ? 'Unsubscribe' : 'Subscribe'}
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
};

export default PlaylistList;
