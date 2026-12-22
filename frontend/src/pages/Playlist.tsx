import { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import loadPlaylistById, {
  PlaylistResponseType,
  PlaylistType,
} from '../api/loader/loadPlaylistById';
import { OutletContextType } from './Base';
import { VideoType } from './Home';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import ExpandableText from '../components/ux/ExpandableText';
import Icon from '../components/ux/Icon';
import Menu, { MenuItem } from '../components/ux/Menu';
import LoadingIndicator from '../components/LoadingIndicator';
import MarkAllWatched from '../components/MarkAllWatched';
import Filterbar from '../components/Filterbar';
import loadChannelById, { ChannelResponseType } from '../api/loader/loadChannelById';
import VideoList from '../components/VideoList';
import Pagination, { PaginationType } from '../components/Pagination';
import Linkify from '../components/Linkify';
import { ViewStyleNames, ViewStyleNamesType } from '../configuration/constants/ViewStyle';
import updateChannelSubscription from '../api/actions/updateChannelSubscription';
import updatePlaylistSubscription from '../api/actions/updatePlaylistSubscription';
import deletePlaylist from '../api/actions/deletePlaylist';
import Routes from '../configuration/routes/RouteList';
import formatDate from '../functions/formatDates';
import queueReindex from '../api/actions/queueReindex';
import CheckSourceButton from '../components/CheckSourceButton';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import EmbeddableVideoPlayer from '../components/EmbeddableVideoPlayer';
import loadVideoListByFilter, {
  VideoTypes,
  WatchTypes,
  WatchTypesEnum,
} from '../api/loader/loadVideoListByPage';
import apiFailure from '../functions/apiFailure';
import useIsAdmin from '../functions/useIsAdmin';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { ApiResponseType } from '../functions/APIClient';
import NotFound from './NotFound';
import updatePlaylistSortOrder from '../api/actions/updatePlaylistSortOrder';
import { RuleBadge } from '../components/ux/Badges';
import AutoDownloadSwitch, { AUTO_DOWNLOAD_HELP } from '../components/ux/AutoDownloadSwitch';
import EmbyPlaylistSwitch, { EMBY_PLAYLIST_HELP } from '../components/ux/EmbyPlaylistSwitch';
import EmbyTagsSelect, { EMBY_TAGS_HELP } from '../components/ux/EmbyTagsSelect';
import useEmbyTags from '../functions/useEmbyTags';
import { useFilterBarTempConf } from '../stores/FilterbarTempConf';
import { HideWatchedType, HideWatchedName } from '../configuration/constants/HideWatched';

export type VideoResponseType = {
  data?: VideoType[];
  paginate?: PaginationType;
};

const Playlist = () => {
  const { playlistId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const videoId = searchParams.get('videoId');

  const { userConfig } = useUserConfigStore();
  const embyTags = useEmbyTags();
  const { filterHeight } = useFilterBarTempConf();
  const { currentPage, setCurrentPage } = useOutletContext() as OutletContextType;
  const isAdmin = useIsAdmin();

  const [refresh, setRefresh] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState('');
  /** what's left to watch, whatever the filters show */
  const [unwatched, setUnwatched] = useState<{ count: number; next?: string }>();

  const [playlistResponse, setPlaylistResponse] = useState<ApiResponseType<PlaylistResponseType>>();
  const [channelResponse, setChannelResponse] = useState<ApiResponseType<ChannelResponseType>>();
  const [videoResponse, setVideoResponse] = useState<ApiResponseType<VideoResponseType>>();

  const { data: playlistResponseData, error: playlistResponseError } = playlistResponse ?? {};
  const { data: channelResponseData } = channelResponse ?? {};
  const { data: videoResponseData } = videoResponse ?? {};

  const playlist = playlistResponseData;
  const channel = channelResponseData;
  const videos = videoResponseData?.data;
  const pagination = videoResponseData?.paginate;

  const entries = playlist?.playlist_entries ?? [];
  const downloaded = entries.filter(entry => entry.downloaded);
  const viewStyle = userConfig.view_style_home; // its a list of videos, so view_style_home

  useEffect(() => {
    (async () => {
      const playlist = await loadPlaylistById(playlistId);
      const video = await loadVideoListByFilter({
        playlist: playlistId,
        page: currentPage,
        watch:
          userConfig.hide_watched_playlist === null
            ? null
            : ((userConfig.hide_watched_playlist
                ? WatchTypesEnum.Watched
                : WatchTypesEnum.Unwatched) as WatchTypes),
        type: userConfig.vid_type_filter as VideoTypes,
        height: filterHeight,
      });

      const left = await loadVideoListByFilter({ playlist: playlistId, watch: 'unwatched' });
      setUnwatched({
        count: left.data?.paginate?.total_hits ?? 0,
        next: left.data?.data?.[0]?.youtube_id,
      });

      setPlaylistResponse(playlist);
      setVideoResponse(video);

      const { data: playlistResponseData } = playlist ?? {};

      const isCustomPlaylist = playlistResponseData?.playlist_type === 'custom';
      if (!isCustomPlaylist) {
        const channel = await loadChannelById(playlistResponseData?.playlist_channel_id || '');
        setChannelResponse(channel);
      }
      setRefresh(false);
    })();
  }, [
    playlistId,
    userConfig.hide_watched_playlist,
    userConfig.vid_type_filter,
    filterHeight,
    refresh,
    currentPage,
    pagination?.current_page,
    videoId,
  ]);

  const errorMessage = playlistResponseError?.error;

  if (errorMessage) {
    return <NotFound failType="playlist" />;
  }

  if (!playlist || !playlistId) {
    return (
      <div className="boxed-content">
        <LoadingIndicator />
      </div>
    );
  }

  const isCustomPlaylist = playlist.playlist_type === 'custom';
  const isFiltered =
    userConfig.hide_watched_playlist !== null ||
    Boolean(userConfig.vid_type_filter) ||
    filterHeight !== '';
  const watchedCount = Math.max(0, downloaded.length - (unwatched?.count ?? 0));
  const playId = unwatched?.next ?? downloaded[0]?.youtube_id;

  /** open the next video to watch and go on through the playlist */
  const play = () => {
    localStorage.setItem('playlistAutoplay', 'true');
    localStorage.setItem('playlistIdForAutoplay', playlistId);
    navigate(Routes.Video(playId));
  };

  const refreshMetadata = async (withVideos: boolean) => {
    await queueReindex([playlistId], 'playlist', withVideos);
    setMessage(
      withVideos
        ? 'Refreshing the playlist and its videos from YouTube.'
        : 'Refreshing the playlist from YouTube.',
    );
  };

  return (
    <>
      <title>{`TA | Playlist: ${playlist.playlist_name}`}</title>
      <ScrollToTopOnNavigate />
      <div className="boxed-content">
        <div className="title-bar">
          <h1>{playlist.playlist_name}</h1>
          <p className="video-facts">
            {isCustomPlaylist ? (
              <span>Your playlist</span>
            ) : (
              <Link to={Routes.Channel(playlist.playlist_channel_id)}>
                {playlist.playlist_channel}
              </Link>
            )}
            <span>
              {downloaded.length} of {entries.length} videos downloaded
            </span>
            {!isCustomPlaylist &&
              (playlist.playlist_active ? (
                <a
                  href={`https://www.youtube.com/playlist?list=${playlist.playlist_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open on YouTube
                </a>
              ) : (
                <span>No longer on YouTube</span>
              ))}
            <span>Refreshed {formatDate(playlist.playlist_last_refresh)}</span>
          </p>
        </div>

        {downloaded.length > 0 && unwatched && (
          <div className="watch-progress">
            <span>
              {watchedCount} of {downloaded.length} watched
            </span>
            <progress
              aria-label={`Watched ${watchedCount} of ${downloaded.length}`}
              value={watchedCount}
              max={downloaded.length}
            />
          </div>
        )}

        <div className="ux-toolbar">
          {playId && (
            <button type="button" className="primary" onClick={play}>
              <Icon name="play" size={18} />
              <span>{watchedCount > 0 && unwatched?.next ? 'Continue' : 'Play'}</span>
            </button>
          )}
          {isAdmin && !isCustomPlaylist && (
            <>
              <button
                type="button"
                title={
                  playlist.playlist_subscribed
                    ? 'Stop checking this playlist for new videos. Downloaded videos stay.'
                    : 'Check this playlist for new videos on the schedule'
                }
                onClick={async () => {
                  await updatePlaylistSubscription(playlistId, !playlist.playlist_subscribed);
                  setRefresh(true);
                }}
              >
                {playlist.playlist_subscribed ? 'Unsubscribe' : 'Subscribe'}
              </button>
              <CheckSourceButton
                kind="playlist"
                id={playlist.playlist_id}
                name={playlist.playlist_name}
              />
            </>
          )}
          {downloaded.length > 0 && (
            <MarkAllWatched
              id={playlistId}
              name={playlist.playlist_name}
              count={downloaded.length}
              onDone={() => setRefresh(true)}
            />
          )}
          {isAdmin && (
            <Menu label={`More actions for ${playlist.playlist_name}`} text="More">
              {close => (
                <>
                  {!isCustomPlaylist && (
                    <>
                      {channel && (
                        <MenuItem
                          onClick={async () => {
                            close();
                            await updateChannelSubscription(
                              channel.channel_id,
                              !channel.channel_subscribed,
                            );
                            setRefresh(true);
                          }}
                        >
                          {channel.channel_subscribed ? 'Unsubscribe from' : 'Subscribe to'}{' '}
                          {channel.channel_name}
                        </MenuItem>
                      )}
                      <MenuItem
                        onClick={() => {
                          close();
                          refreshMetadata(false);
                        }}
                      >
                        Refresh metadata
                      </MenuItem>
                      <label className="ux-menu-field">
                        Video order
                        <select
                          value={playlist.playlist_sort_order}
                          onChange={async event => {
                            await updatePlaylistSortOrder(
                              playlist.playlist_id,
                              event.target.value as PlaylistType['playlist_sort_order'],
                            );
                            setRefresh(true);
                          }}
                        >
                          <option value="top">As on YouTube</option>
                          <option value="bottom">Reversed</option>
                        </select>
                      </label>
                    </>
                  )}
                  <MenuItem
                    onClick={() => {
                      close();
                      refreshMetadata(true);
                    }}
                  >
                    Refresh metadata of its videos
                  </MenuItem>
                  <MenuItem
                    danger
                    onClick={() => {
                      close();
                      setConfirmDelete(true);
                    }}
                  >
                    Delete playlist…
                  </MenuItem>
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

        {!isCustomPlaylist && (
          <div className="ux-header-badges">
            <span className="ux-badge-label" title={AUTO_DOWNLOAD_HELP}>
              Auto-download
            </span>
            <AutoDownloadSwitch
              kind="playlist"
              id={playlist.playlist_id}
              name={playlist.playlist_name}
              value={playlist.auto_download}
              canEdit={isAdmin}
              onSaved={() => setRefresh(true)}
            />
            <span className="ux-badge-label" title={EMBY_TAGS_HELP}>
              Visible to
            </span>
            <EmbyTagsSelect
              kind="playlist"
              id={playlist.playlist_id}
              name={playlist.playlist_name}
              value={playlist.emby_tags}
              knownTags={embyTags}
              canEdit={isAdmin}
              onSaved={() => setRefresh(true)}
            />
            <span className="ux-badge-label" title={EMBY_PLAYLIST_HELP}>
              Emby playlist
            </span>
            <EmbyPlaylistSwitch
              id={playlist.playlist_id}
              name={playlist.playlist_name}
              value={playlist.emby_playlist}
              canEdit={isAdmin}
              onSaved={() => setRefresh(true)}
            />
            {channel && (
              <>
                <span className="ux-badge-label" title="Playlists use their channel's rule">
                  Channel rule
                </span>
                <RuleBadge
                  channelId={channel.channel_id}
                  channelName={channel.channel_name}
                  rule={channel.download_rule}
                  canEdit={isAdmin}
                  onSaved={() => setRefresh(true)}
                />
              </>
            )}
          </div>
        )}

        {playlist.playlist_description && (
          <section className="ux-panel" aria-label="Description">
            <ExpandableText>
              <Linkify>{playlist.playlist_description}</Linkify>
            </ExpandableText>
          </section>
        )}
      </div>

      <EmbeddableVideoPlayer videoId={videoId} />

      <div className="boxed-content">
        <Filterbar
          viewStyle={ViewStyleNames.Home as ViewStyleNamesType} // its a list of videos, so ViewStyleNames.Home
          hideWatched={HideWatchedName.Playlist as HideWatchedType}
          showSort={false}
          showTypeFilter={true}
        />
        {videos?.length === 0 && !isFiltered ? (
          <p className="ux-empty-state">
            {isCustomPlaylist ? (
              <>
                Nothing in this playlist yet. Open a video and choose <em>Add to playlist</em>.
              </>
            ) : (
              <>
                Nothing downloaded from this playlist yet.
                {isAdmin && (
                  <>
                    {' '}
                    Videos already found are under <Link to={Routes.Downloads}>Found videos</Link>.
                  </>
                )}
              </>
            )}
          </p>
        ) : (
          <VideoList
            videoList={videos}
            viewStyle={viewStyle}
            playlistId={playlistId}
            showReorderButton={isCustomPlaylist && Boolean(isAdmin)}
            refreshVideoList={setRefresh}
          />
        )}
        {pagination && <Pagination pagination={pagination} setPage={setCurrentPage} />}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${playlist.playlist_name}?`}
          onClose={() => setConfirmDelete(false)}
          choices={[
            {
              label: 'Delete the playlist only',
              run: async () => {
                const result = await deletePlaylist(playlistId, false);
                if (apiFailure(result) === null) navigate(Routes.Playlists);
                return result;
              },
            },
            ...(downloaded.length > 0
              ? [
                  {
                    label: `Delete it and ${downloaded.length} video${downloaded.length === 1 ? '' : 's'}`,
                    danger: true,
                    run: async () => {
                      const result = await deletePlaylist(playlistId, true);
                      if (apiFailure(result) === null) navigate(Routes.Playlists);
                      return result;
                    },
                  },
                ]
              : []),
          ]}
        >
          <p>
            Deleting only the playlist keeps its videos in the archive.
            {downloaded.length > 0 &&
              ' Deleting the videos too removes their files from the disk and can’t be undone.'}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default Playlist;
