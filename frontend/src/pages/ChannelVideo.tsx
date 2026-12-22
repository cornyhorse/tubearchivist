import { useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { ChannelOutletContextType } from './ChannelBase';
import VideoList from '../components/VideoList';
import Pagination from '../components/Pagination';
import Filterbar from '../components/Filterbar';
import { ViewStyleNames, ViewStyleNamesType } from '../configuration/constants/ViewStyle';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import EmbeddableVideoPlayer from '../components/EmbeddableVideoPlayer';
import loadVideoListByFilter, {
  VideoListByFilterResponseType,
  VideoTypes,
  WatchTypes,
  WatchTypesEnum,
} from '../api/loader/loadVideoListByPage';
import loadChannelAggs, { ChannelAggsType } from '../api/loader/loadChannelAggs';
import humanFileSize from '../functions/humanFileSize';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { FileSizeUnits } from '../api/actions/updateUserConfig';
import { ApiResponseType } from '../functions/APIClient';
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

  const [refresh, setRefresh] = useState(false);
  const { filterHeight } = useFilterBarTempConf();

  const [videoResponse, setVideoReponse] =
    useState<ApiResponseType<VideoListByFilterResponseType>>();
  const [videoAggsResponse, setVideoAggsResponse] = useState<ApiResponseType<ChannelAggsType>>();

  const { data: videoResponseData } = videoResponse ?? {};
  const videoList = videoResponseData?.data;
  const pagination = videoResponseData?.paginate;
  const videoAggs = videoAggsResponse?.data;

  const useSiUnits = userConfig.file_size_unit === FileSizeUnits.Metric;
  const viewStyle = userConfig.view_style_home;
  const isFiltered = userConfig.hide_watched_channel !== null || filterHeight !== '';

  useEffect(() => {
    (async () => {
      const videos = await loadVideoListByFilter({
        channel: channelId,
        page: currentPage,
        watch:
          userConfig.hide_watched_channel === null
            ? null
            : ((userConfig.hide_watched_channel
                ? WatchTypesEnum.Watched
                : WatchTypesEnum.Unwatched) as WatchTypes),
        sort: userConfig.sort_by,
        order: userConfig.sort_order,
        type: videoType,
        height: filterHeight,
      });
      const channelAggs = await loadChannelAggs(channelId);

      setVideoReponse(videos);
      setVideoAggsResponse(channelAggs);
      setRefresh(false);
    })();
  }, [
    refresh,
    userConfig.sort_by,
    userConfig.sort_order,
    userConfig.hide_watched_channel,
    filterHeight,
    currentPage,
    channelId,
    pagination?.current_page,
    videoType,
    videoId,
  ]);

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
                onDone={() => setRefresh(true)}
              />
            )}
          </div>
        )}

        <Filterbar
          viewStyle={ViewStyleNames.Home as ViewStyleNamesType}
          hideWatched={HideWatchedName.Channel as HideWatchedType}
        />

        {videoList?.length === 0 && !isFiltered ? (
          <p className="ux-empty-state">
            Nothing downloaded here yet. <em>Check for new videos</em> looks for this channel’s
            videos now.
          </p>
        ) : (
          <VideoList videoList={videoList} viewStyle={viewStyle} refreshVideoList={setRefresh} />
        )}
        {pagination && <Pagination pagination={pagination} setPage={setCurrentPage} />}
      </div>
    </>
  );
};

export default ChannelVideo;
