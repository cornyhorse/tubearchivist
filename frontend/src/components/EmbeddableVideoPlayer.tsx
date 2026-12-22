import { useCallback, useEffect, useRef } from 'react';
import VideoPlayer from './VideoPlayer';
import loadVideoById from '../api/loader/loadVideoById';
import WatchedCheckBox from './WatchedCheckBox';
import Icon from './ux/Icon';
import GoogleCast from './GoogleCast';
import updateWatchedState from '../api/actions/updateWatchedState';
import formatNumbers from '../functions/formatNumbers';
import { Link, useSearchParams } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import loadPlaylistById from '../api/loader/loadPlaylistById';
import { useAppSettingsStore } from '../stores/AppSettingsStore';
import useLoad from '../functions/useLoad';
import LoadError from './LoadError';

/** the subscribed ones among them; one that can't be loaded is left out */
const loadSubscribedPlaylists = async (ids: string[]) => {
  const answers = await Promise.all(
    ids.map(id =>
      loadPlaylistById(id).then(
        ({ data }) => data,
        error => {
          console.error('could not load a playlist of the video', error);
          return undefined;
        },
      ),
    ),
  );
  return answers.flatMap(playlist => (playlist?.playlist_subscribed ? [playlist] : []));
};

type EmbeddableVideoPlayerProps = {
  videoId: string | null;
};

const EmbeddableVideoPlayer = ({ videoId }: EmbeddableVideoPlayerProps) => {
  const inlinePlayerRef = useRef<HTMLDivElement>(null);
  const { appSettingsConfig } = useAppSettingsStore();

  const [, setSearchParams] = useSearchParams();

  const {
    data: video,
    error,
    reload,
  } = useLoad(
    useCallback(async () => (videoId ? (await loadVideoById(videoId)).data : undefined), [videoId]),
    { key: videoId },
  );
  const playlistIds = video?.playlist?.join(' ') ?? '';
  const { data: playlists } = useLoad(
    useCallback(
      () => loadSubscribedPlaylists(playlistIds.split(' ').filter(Boolean)),
      [playlistIds],
    ),
    { key: videoId },
  );

  useEffect(() => {
    if (videoId) inlinePlayerRef.current?.scrollIntoView();
  }, [videoId]);

  if (!video || videoId === null) {
    return (
      <div ref={inlinePlayerRef} className="player-wrapper">
        {videoId && <LoadError error={error} retry={reload} />}
      </div>
    );
  }

  const name = video.title;
  const channelId = video.channel.channel_id;
  const channelName = video.channel.channel_name;
  const watched = video.player.watched;
  const sponsorblock = video.sponsorblock;
  const views = formatNumbers(video.stats.view_count);
  const archived = video.source === 'archive';
  const hasLikes = video.stats.like_count > 0;
  const likes = formatNumbers(video.stats.like_count);
  const hasDislikes = video.stats.dislike_count > 0 && appSettingsConfig.downloads.integrate_ryd;
  const dislikes = formatNumbers(video.stats.dislike_count);
  const cast = appSettingsConfig.application.enable_cast;

  return (
    <>
      <div ref={inlinePlayerRef} className="player-wrapper">
        <div className="video-player">
          <VideoPlayer
            video={video}
            sponsorBlock={sponsorblock}
            embed={true}
            autoplay={true}
            onWatchStateChanged={reload}
          />

          <div className="player-title">
            <div className="player-title-text">
              <p className="video-title">
                <Link to={Routes.Video(videoId)}>{name}</Link>
              </p>
              <p className="video-meta">
                <Link to={Routes.Channel(channelId)}>{channelName}</Link>
                {playlists?.map(({ playlist_id, playlist_name }) => (
                  <Link key={playlist_id} to={Routes.Playlist(playlist_id)}>
                    {playlist_name}
                  </Link>
                ))}
                {!archived && <span>{views} views</span>}
                {hasLikes && <span>{likes} likes</span>}
                {hasDislikes && <span>{dislikes} dislikes</span>}
              </p>
            </div>

            {cast && <GoogleCast video={video} setRefresh={reload} onWatchStateChanged={reload} />}

            <WatchedCheckBox
              watched={watched}
              title={name}
              onClick={status => updateWatchedState({ id: videoId, is_watched: status })}
              onDone={reload}
            />

            <button
              type="button"
              onClick={() => {
                setSearchParams(params => {
                  const newParams = new URLSearchParams(params);
                  newParams.delete('videoId');
                  newParams.delete('t');
                  return newParams;
                });
              }}
            >
              <Icon name="close" size={18} />
              <span>Close player</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
};

export default EmbeddableVideoPlayer;
