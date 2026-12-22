import getApiUrl from '../configuration/getApiUrl';
import defaultChannelIcon from '/img/default-channel-icon.jpg';

type ChannelIconProps = {
  channelThumbUrl: string | undefined;
};

const ChannelIcon = ({ channelThumbUrl }: ChannelIconProps) => {
  let src = `${getApiUrl()}${channelThumbUrl}`;

  if (channelThumbUrl === undefined) {
    src = defaultChannelIcon;
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={({ currentTarget }) => {
        currentTarget.onerror = null; // prevents looping
        currentTarget.src = defaultChannelIcon;
      }}
    />
  );
};

export default ChannelIcon;
