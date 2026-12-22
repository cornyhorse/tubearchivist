import { useNavigate, useParams } from 'react-router-dom';
import loadVideoById from '../api/loader/loadVideoById';
import { Fragment, useCallback, useEffect, useState } from 'react';
import VideoPlayer from '../components/VideoPlayer';
import Routes from '../configuration/routes/RouteList';
import Linkify from '../components/Linkify';
import loadSimilarVideosById from '../api/loader/loadSimilarVideosById';
import VideoList from '../components/VideoList';
import humanFileSize from '../functions/humanFileSize';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import ChannelOverview from '../components/ChannelOverview';
import capitalizeFirstLetter from '../functions/capitalizeFirstLetter';
import formatDate from '../functions/formatDates';
import formatNumbers from '../functions/formatNumbers';
import GoogleCast from '../components/GoogleCast';
import loadCustomPlaylists from '../api/loader/loadCustomPlaylists';
import loadCommentsbyVideoId from '../api/loader/loadCommentsbyVideoId';
import ExpandableText from '../components/ux/ExpandableText';
import LoadError from '../components/LoadError';
import LoadingIndicator from '../components/LoadingIndicator';
import PlaylistNav from '../components/PlaylistNav';
import VideoActions from '../components/VideoActions';
import CommentBox from '../components/CommentBox';
import VideoChoices from '../components/rules/VideoChoices';
import loadVideoNav from '../api/loader/loadVideoNav';
import useIsAdmin from '../functions/useIsAdmin';
import { useAppSettingsStore } from '../stores/AppSettingsStore';
import { FileSizeUnits } from '../api/actions/updateUserConfig';
import { useUserConfigStore } from '../stores/UserConfigStore';
import NotFound from './NotFound';
import useLoad from '../functions/useLoad';
import bitsToBytes from '../functions/bitsToBytes';

type VideoParams = {
  videoId: string;
};

export type SponsorBlockSegmentType = {
  category: string;
  actionType: string;
  segment: number[];
  UUID: string;
  videoDuration: number;
  locked: number;
  votes: number;
};

export type SponsorBlockType = {
  last_refresh: number;
  has_unlocked: boolean;
  is_enabled: boolean;
  segments: SponsorBlockSegmentType[];
  message?: string;
};

const Video = () => {
  const { videoId } = useParams() as VideoParams;
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const { appSettingsConfig } = useAppSettingsStore();
  const { userConfig } = useUserConfigStore();

  const [seekToTimestamp, setSeekToTimestamp] = useState<number>();
  const [playlistAutoplay, setPlaylistAutoplay] = useState(
    localStorage.getItem('playlistAutoplay') === 'true',
  );
  const [playlistIdForAutoplay, setPlaylistIDForAutoplay] = useState<string | undefined>(
    localStorage.getItem('playlistIdForAutoplay') ?? '',
  );
  const [round, setRound] = useState(0);
  const refresh = () => setRound(count => count + 1);

  // no key: the player stays on the page, with its theater mode, until the next video is here
  const { data: video, error } = useLoad(
    useCallback(async () => (await loadVideoById(videoId)).data, [videoId]),
    { again: round },
  );
  // the page works without any of these
  const aside = { key: videoId, again: round };
  const { data: similarVideos } = useLoad(
    useCallback(async () => (await loadSimilarVideosById(videoId)).data, [videoId]),
    aside,
  );
  const { data: playlistNav } = useLoad(
    useCallback(async () => (await loadVideoNav(videoId)).data, [videoId]),
    aside,
  );
  const {
    data: comments,
    error: commentsError,
    reload: reloadComments,
  } = useLoad(
    useCallback(async () => (await loadCommentsbyVideoId(videoId)).data, [videoId]),
    aside,
  );
  const { data: customPlaylists } = useLoad(loadCustomPlaylists, { again: round });

  const handleTimestampClick = (seconds: number) => {
    setSeekToTimestamp(seconds);
  };

  useEffect(() => {
    localStorage.setItem('playlistAutoplay', playlistAutoplay.toString());

    if (!playlistAutoplay) {
      localStorage.setItem('playlistIdForAutoplay', '');

      return;
    }

    localStorage.setItem('playlistIdForAutoplay', playlistIdForAutoplay || '');
  }, [playlistAutoplay, playlistIdForAutoplay]);

  if (error?.status === 404) {
    return <NotFound failType="video" />;
  }

  if (!video || (error && video.youtube_id !== videoId)) {
    return (
      <div className="boxed-content">
        {error ? <LoadError error={error} retry={refresh} /> : <LoadingIndicator />}
      </div>
    );
  }

  const archived = video.source === 'archive';
  const sponsorBlock = video.sponsorblock;
  const commentCount = video.comment_count ?? 0;
  const useSiUnits = userConfig.file_size_unit === FileSizeUnits.Metric;

  const cast = appSettingsConfig.application.enable_cast;

  return (
    <>
      <title>{`TA | ${video.title}`}</title>
      <ScrollToTopOnNavigate />

      <VideoPlayer
        video={video}
        sponsorBlock={sponsorBlock}
        autoplay={playlistAutoplay}
        seekToTimestamp={seekToTimestamp}
        setSeekToTimestamp={setSeekToTimestamp}
        onWatchStateChanged={refresh}
        onVideoEnd={() => {
          if (!playlistAutoplay) {
            return;
          }

          const playlist = playlistNav?.find(playlist => {
            return playlist.playlist_meta.playlist_id === playlistIdForAutoplay;
          });
          const nextYoutubeId = playlist?.playlist_next?.youtube_id;

          if (nextYoutubeId) {
            navigate(Routes.Video(nextYoutubeId));
          }
        }}
      />

      <div className="boxed-content">
        <LoadError error={error} retry={refresh} />
      </div>
      <div className="boxed-content video-page">
        <div className="video-page-main">
          <div className="title-bar">
            <h1 id="video-title">{video.title}</h1>
            <p className="video-facts">
              <span>{formatDate(video.published)}</span>
              {!archived && <span>{formatNumbers(video.stats.view_count)} views</span>}
              {!archived && video.stats.like_count > 0 && (
                <span>{formatNumbers(video.stats.like_count)} likes</span>
              )}
              {!archived && video.stats.dislike_count > 0 && (
                <span>{formatNumbers(video.stats.dislike_count)} dislikes</span>
              )}
              {!archived && video.stats.average_rating > 0 && (
                <span>rated {video.stats.average_rating.toFixed(1)} of 5</span>
              )}
              {archived && <span>From files you added</span>}
              {!archived && !video.active && <span>No longer on YouTube</span>}
            </p>
          </div>

          <div className="video-head">
            <ChannelOverview
              channelId={video.channel.channel_id}
              channelname={video.channel.channel_name}
              channelSubs={video.channel.channel_subs}
              channelSubscribed={video.channel.channel_subscribed}
              channelThumbUrl={video.channel.channel_thumb_url}
              archived={archived}
              setRefresh={refresh}
            />
            {cast && (
              <GoogleCast video={video} setRefresh={refresh} onWatchStateChanged={refresh} />
            )}
            <VideoActions
              key={videoId}
              video={video}
              customPlaylists={customPlaylists}
              onChanged={refresh}
            />
          </div>

          {(video.description || video.tags?.length > 0) && (
            <section className="ux-panel" aria-label="Description">
              {video.description && (
                <ExpandableText key={videoId}>
                  <Linkify onTimestampClick={handleTimestampClick}>{video.description}</Linkify>
                </ExpandableText>
              )}
              {video.tags?.length > 0 && (
                <ul className="tag-list" aria-label="Tags">
                  {video.tags.map(tag => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <details className="ux-panel">
            <summary>File details</summary>
            <dl className="ux-facts">
              {video.media_size > 0 && (
                <>
                  <dt>Size</dt>
                  <dd>{humanFileSize(video.media_size, useSiUnits)}</dd>
                </>
              )}
              {video.streams?.map(stream => (
                <Fragment key={stream.index}>
                  <dt>{capitalizeFirstLetter(stream.type)}</dt>
                  <dd>
                    {stream.codec}, {humanFileSize(bitsToBytes(stream.bitrate), useSiUnits)}/s
                    {Boolean(stream.width) && `, ${stream.width}×${stream.height}`}
                  </dd>
                </Fragment>
              ))}
              <dt>Downloaded</dt>
              <dd>{formatDate(video.date_downloaded * 1000)}</dd>
              {!archived && (
                <>
                  <dt>Metadata refreshed</dt>
                  <dd>{formatDate(video.vid_last_refresh)}</dd>
                </>
              )}
              <dt>ID</dt>
              <dd>
                <code>{video.youtube_id}</code>
              </dd>
            </dl>
          </details>

          {isAdmin && <VideoChoices youtubeId={video.youtube_id} />}

          <section className="comments-section" aria-labelledby="comments-title">
            <h2 id="comments-title">
              {commentCount > 0 ? `${formatNumbers(commentCount)} comments` : 'Comments'}
            </h2>
            {commentCount === 0 && <p className="ux-muted">No comments were saved.</p>}
            {commentCount > 0 && <LoadError error={commentsError} retry={reloadComments} />}
            {commentCount > 0 &&
              comments?.map(comment => (
                <CommentBox
                  key={comment.comment_id}
                  comment={comment}
                  onTimestampClick={handleTimestampClick}
                />
              ))}
          </section>
        </div>

        <aside className="video-page-side" aria-label="More videos">
          {playlistNav?.map(nav => {
            const playlistId = nav.playlist_meta.playlist_id;
            return (
              <PlaylistNav
                key={playlistId}
                nav={nav}
                autoplay={playlistAutoplay && playlistIdForAutoplay === playlistId}
                onAutoplayChange={on => {
                  setPlaylistIDForAutoplay(on ? playlistId : '');
                  setPlaylistAutoplay(on);
                }}
              />
            );
          })}
          <section className="side-section" aria-labelledby="similar-title">
            <h2 id="similar-title">Similar videos</h2>
            <VideoList
              videoList={similarVideos}
              viewStyle="list"
              refreshVideoList={refresh}
              allowInlinePlay={false}
            />
          </section>
        </aside>
      </div>
    </>
  );
};

export default Video;
