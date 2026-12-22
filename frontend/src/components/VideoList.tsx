import { ViewStylesEnum, ViewStylesType } from '../configuration/constants/ViewStyle';
import { VideoType } from '../pages/Home';
import VideoListItem from './VideoListItem';
import VideoListItemTable from './VideoListItemTable';
import LoadingIndicator from './LoadingIndicator';

type VideoListProps = {
  videoList: VideoType[] | undefined;
  viewStyle: ViewStylesType;
  playlistId?: string;
  showReorderButton?: boolean;
  allowInlinePlay?: boolean;
  refreshVideoList: (refresh: boolean) => void;
};

const VideoList = ({
  videoList,
  viewStyle,
  playlistId,
  showReorderButton = false,
  allowInlinePlay = true,
  refreshVideoList,
}: VideoListProps) => {
  if (!videoList) {
    return <LoadingIndicator />;
  }
  if (videoList.length === 0) {
    return <p className="ux-empty-state">No videos match.</p>;
  }

  if (viewStyle === ViewStylesEnum.Table) {
    return <VideoListItemTable videoList={videoList} refreshVideoList={refreshVideoList} />;
  }

  return (
    <div className={`video-list ${viewStyle}`}>
      {videoList.map(video => {
        return (
          <VideoListItem
            key={video.youtube_id}
            video={video}
            viewStyle={viewStyle}
            playlistId={playlistId}
            showReorderButton={showReorderButton}
            allowInlinePlay={allowInlinePlay}
            refreshVideoList={refreshVideoList}
          />
        );
      })}
    </div>
  );
};

export default VideoList;
