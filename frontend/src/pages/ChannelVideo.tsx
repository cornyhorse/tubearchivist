import { useCallback } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { ChannelOutletContextType } from './ChannelBase';
import VideoList from '../components/VideoList';
import Pagination from '../components/Pagination';
import Filterbar from '../components/Filterbar';
import { ViewStyleNames, ViewStyleNamesType } from '../configuration/constants/ViewStyle';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import EmbeddableVideoPlayer from '../components/EmbeddableVideoPlayer';
import loadVideoListByFilter, {
  VideoTypes,
  WatchTypes,
  WatchTypesEnum,
} from '../api/loader/loadVideoListByPage';
import loadChannelAggs from '../api/loader/loadChannelAggs';
import humanFileSize from '../functions/humanFileSize';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { FileSizeUnits } from '../api/actions/updateUserConfig';
import useLoad from '../functions/useLoad';
import LoadError from '../components/LoadError';
import { useFilterBarTempConf } from '../stores/FilterbarTempConf';
import { HideWatchedName, HideWatchedType } from '../configuration/constants/HideWatched';
import MarkAllWatched from '../components/MarkAllWatched';

type ChannelVideoProps = {
  videoType: VideoTypes;
};

const ChannelVideo = ({ videoType }: ChannelVideoProps) => {
  const { userConfig } = useUserConfigStore();
  const { currentPage, setCurrentPage, channel } = useOutletContext() as ChannelOutletContextType;
  const channelId = channel.channel_id;
  const [searchParams] = useSearchParams();
  const videoId = searchParams.get('videoId');

  const { filterHeight } = useFilterBarTempConf();

  const watchFilter = userConfig.hide_watched_channel;
  const { sort_by: sort, sort_order: order } = userConfig;
  const {
    data: videos,
    error,
    reload: reloadVideos,
  } = useLoad(
    useCallback(
      async () =>
        (
          await loadVideoListByFilter({
            channel: channelId,
            page: currentPage,
            watch:
              watchFilter === null
                ? null
                : ((watchFilter ? WatchTypesEnum.Watched : WatchTypesEnum.Unwatched) as WatchTypes),
            sort,
            order,
            type: videoType,
            height: filterHeight,
          })
        ).data,
      [channelId, currentPage, watchFilter, sort, order, videoType, filterHeight],
    ),
    // the player opening or closing changes what's watched
    { key: `${channelId} ${videoType}`, again: videoId },
  );
  const { data: videoAggs, reload: reloadAggs } = useLoad(
    useCallback(async () => (await loadChannelAggs(channelId)).data, [channelId]),
    { key: channelId },
  );
  const refresh = () => {
    reloadVideos();
    reloadAggs();
  };

  const videoList = videos?.data;
  const pagination = videos?.paginate;

  const useSiUnits = userConfig.file_size_unit === FileSizeUnits.Metric;
  const viewStyle = userConfig.view_style_home;
  const isFiltered = userConfig.hide_watched_channel !== null || filterHeight !== '';

  return (
    <>
      <title>{`TA | Channel: ${channel.channel_name}`}</title>
      <ScrollToTopOnNavigate />

      <EmbeddableVideoPlayer videoId={videoId} />

      <div className="boxed-content">
        {videoAggs && (
          <div className="summary-line">
            <p className="ux-muted">
              {videoAggs.total_items.value} video{videoAggs.total_items.value === 1 ? '' : 's'}
              {videoAggs.total_items.value > 0 && (
                <>
                  {' · '}
                  {videoAggs.total_duration.value_str} of playback{' · '}
                  {humanFileSize(videoAggs.total_size.value, useSiUnits)}
                </>
              )}
            </p>
            {videoAggs.total_items.value > 0 && (
              <MarkAllWatched
                id={channelId}
                name={channel.channel_name}
                count={videoAggs.total_items.value}
                onDone={refresh}
              />
            )}
          </div>
        )}

        <Filterbar
          viewStyle={ViewStyleNames.Home as ViewStyleNamesType}
          hideWatched={HideWatchedName.Channel as HideWatchedType}
        />

        <LoadError error={error} retry={reloadVideos} />
        {videoList?.length === 0 && !isFiltered ? (
          <p className="ux-empty-state">
            Nothing downloaded here yet. <em>Check for new videos</em> looks for this channel’s
            videos now.
          </p>
        ) : (
          !(error && !videoList) && (
            <VideoList videoList={videoList} viewStyle={viewStyle} refreshVideoList={refresh} />
          )
        )}
        {pagination && <Pagination pagination={pagination} setPage={setCurrentPage} />}
      </div>
    </>
  );
};

export default ChannelVideo;
