import getApiUrl from '../configuration/getApiUrl';
import defaultVideoThumb from '/img/default-video-thumb.jpg';

type VideoThumbnailProps = {
  videoThumbUrl: string | undefined;
};

const VideoThumbnail = ({ videoThumbUrl }: VideoThumbnailProps) => {
  let src = `${getApiUrl()}${videoThumbUrl}`;

  if (videoThumbUrl === undefined) {
    src = defaultVideoThumb;
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={({ currentTarget }) => {
        currentTarget.onerror = null; // prevents looping
        currentTarget.src = defaultVideoThumb;
      }}
    />
  );
};

export default VideoThumbnail;
