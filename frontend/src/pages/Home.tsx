import { useCallback } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import Pagination from '../components/Pagination';
import loadVideoListByFilter, {
  VideoTypes,
  WatchTypes,
  WatchTypesEnum,
} from '../api/loader/loadVideoListByPage';
import VideoList from '../components/VideoList';
import { ChannelType } from './Channels';
import { OutletContextType } from './Base';
import Filterbar from '../components/Filterbar';
import { ViewStyleNames, ViewStyleNamesType } from '../configuration/constants/ViewStyle';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import EmbeddableVideoPlayer from '../components/EmbeddableVideoPlayer';
import { SponsorBlockType } from './Video';
import { useUserConfigStore } from '../stores/UserConfigStore';
import useLoad from '../functions/useLoad';
import LoadError from '../components/LoadError';
import { useFilterBarTempConf } from '../stores/FilterbarTempConf';
import { HideWatchedName, HideWatchedType } from '../configuration/constants/HideWatched';
import useIsAdmin from '../functions/useIsAdmin';
import useHomeLayout, { HOME_LAYOUTS } from '../functions/useHomeLayout';
import { FilterChips } from '../components/ux/Controls';
import loadRecentVideos from '../api/loader/loadRecentVideos';
import ShelvesHome from '../components/home/ShelvesHome';
import TimelineHome from '../components/home/TimelineHome';
import WhatsNewHome from '../components/home/WhatsNewHome';
import LoadingIndicator from '../components/LoadingIndicator';

type PlayerType = {
  watched: boolean;
  duration: number;
  duration_str: string;
  progress: number;
  position: number;
};

type StatsType = {
  view_count: number;
  like_count: number;
  dislike_count: number;
  average_rating: number;
};

export type StreamType = {
  type: string;
  index: number;
  codec: string;
  width?: number;
  height?: number;
  bitrate: number;
};

export type Subtitles = {
  ext: string;
  url: string;
  name: string;
  lang: string;
  source: string;
  media_url: string;
};

export type VideoType = {
  active: boolean;
  /** archive: a file on disk with no YouTube page; absent means youtube */
  source?: 'youtube' | 'archive';
  category: string[];
  channel: ChannelType;
  date_downloaded: number;
  description: string;
  comment_count?: number;
  media_size: number;
  media_url: string;
  player: PlayerType;
  published: string;
  sponsorblock?: SponsorBlockType;
  playlist: string[];
  stats: StatsType;
  streams: StreamType[] | undefined;
  subtitles: Subtitles[];
  tags: string[];
  title: string;
  vid_last_refresh: string;
  vid_thumb_url: string;
  vid_type: string;
  youtube_id: string;
};

type DownloadsType = {
  limit_speed: boolean;
  sleep_interval: number;
  autodelete_days: boolean;
  format: boolean;
  format_sort: boolean;
  add_metadata: boolean;
  subtitle: boolean;
  subtitle_source: boolean;
  subtitle_index: boolean;
  comment_max: boolean;
  comment_sort: string;
  cookie_import: boolean;
  throttledratelimit: boolean;
  extractor_lang: boolean;
  integrate_ryd: boolean;
  integrate_sponsorblock: boolean;
};

export type ConfigType = {
  enable_cast: boolean;
  downloads: DownloadsType;
};

const RECENT_LIMIT = 200;

const HomeLayoutPicker = () => {
  const [layout, setLayout] = useHomeLayout();
  return (
    <div className="ux-home-layout">
      <span className="ux-muted" id="home-layout-label">
        Layout
      </span>
      <FilterChips
        label="Home layout"
        options={HOME_LAYOUTS}
        value={layout}
        onChange={value => setLayout(value)}
      />
    </div>
  );
};

/** Home layouts A–C share one fetch of the newest downloads */
const RecentHome = () => {
  const [layout] = useHomeLayout();
  const {
    data: videos,
    error,
    reload,
  } = useLoad(useCallback(() => loadRecentVideos({ limit: RECENT_LIMIT }), []));

  return (
    <>
      <title>TubeArchivist</title>
      <ScrollToTopOnNavigate />
      <div className="boxed-content">
        <div className="title-split">
          <div className="title-bar">
            <h1>{HOME_LAYOUTS.find(item => item.value === layout)?.label}</h1>
          </div>
          <HomeLayoutPicker />
        </div>
        <LoadError error={error} retry={reload} />
        {videos === undefined && !error && <LoadingIndicator />}
        {videos !== undefined && layout === 'shelves' && <ShelvesHome videos={videos} />}
        {videos !== undefined && layout === 'timeline' && <TimelineHome videos={videos} />}
        {videos !== undefined && layout === 'whatsnew' && <WhatsNewHome videos={videos} />}
      </div>
    </>
  );
};

const Home = () => {
  const [layout] = useHomeLayout();
  if (layout !== 'default') return <RecentHome />;
  return <ClassicHome />;
};

const ClassicHome = () => {
  const isAdmin = useIsAdmin();
  const { userConfig } = useUserConfigStore();
  const { currentPage, setCurrentPage } = useOutletContext() as OutletContextType;
  const [searchParams] = useSearchParams();
  const videoId = searchParams.get('videoId');

  const { filterHeight } = useFilterBarTempConf();
  const { hide_watched, vid_type_filter, sort_by, sort_order } = userConfig;

  const {
    data: videos,
    error,
    reload: reloadVideos,
  } = useLoad(
    useCallback(
      async () =>
        (
          await loadVideoListByFilter({
            page: currentPage,
            watch:
              hide_watched === null
                ? null
                : ((hide_watched
                    ? WatchTypesEnum.Watched
                    : WatchTypesEnum.Unwatched) as WatchTypes),
            type: vid_type_filter as VideoTypes,
            sort: sort_by,
            order: sort_order,
            height: filterHeight,
          })
        ).data,
      [currentPage, hide_watched, vid_type_filter, sort_by, sort_order, filterHeight],
    ),
    // the player opening or closing changes what's watched
    { again: videoId },
  );
  // without it Home still works, so an error isn't shown
  const { data: continueVideos, reload: reloadContinue } = useLoad(
    useCallback(async () => (await loadVideoListByFilter({ watch: 'continue' })).data?.data, []),
    { again: videoId },
  );
  const refresh = () => {
    reloadVideos();
    reloadContinue();
  };

  const videoList = videos?.data;
  const pagination = videos?.paginate;

  const isFiltered =
    userConfig.hide_watched !== null || Boolean(userConfig.vid_type_filter) || filterHeight !== '';

  return (
    <>
      <title>TubeArchivist</title>
      <ScrollToTopOnNavigate />

      <EmbeddableVideoPlayer videoId={videoId} />

      <div className="boxed-content">
        {continueVideos && continueVideos.length > 0 && (
          <section className="video-row" aria-labelledby="continue-watching">
            <h2 id="continue-watching">Continue watching</h2>
            <VideoList videoList={continueVideos} viewStyle="grid" refreshVideoList={refresh} />
          </section>
        )}

        <div className="title-split">
          <div className="title-bar">
            <h1>Recent videos</h1>
          </div>
          <HomeLayoutPicker />
        </div>

        <Filterbar
          viewStyle={ViewStyleNames.Home as ViewStyleNamesType}
          hideWatched={HideWatchedName.Home as HideWatchedType}
          showTypeFilter={true}
        />

        <LoadError error={error} retry={reloadVideos} />
        {videoList?.length === 0 && !isFiltered ? (
          <p className="ux-empty-state">
            No videos yet. Subscribe to a channel under <Link to={Routes.Channels}>Channels</Link>
            {isAdmin && (
              <>
                , or paste a link under <Link to={Routes.Downloads}>Found videos</Link>
              </>
            )}
            .
          </p>
        ) : (
          !(error && !videoList) && (
            <VideoList
              videoList={videoList}
              viewStyle={userConfig.view_style_home}
              refreshVideoList={refresh}
            />
          )
        )}
      </div>

      {pagination && (
        <div className="boxed-content">
          <Pagination pagination={pagination} setPage={setCurrentPage} />
        </div>
      )}
    </>
  );
};

export default Home;
