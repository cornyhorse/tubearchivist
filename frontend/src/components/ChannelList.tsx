import { Link } from 'react-router-dom';
import { ChannelType } from '../pages/Channels';
import Routes from '../configuration/routes/RouteList';
import updateChannelSubscription from '../api/actions/updateChannelSubscription';
import formatNumbers from '../functions/formatNumbers';
import ChannelIcon from './ChannelIcon';
import LoadingIndicator from './LoadingIndicator';
import { useUserConfigStore } from '../stores/UserConfigStore';
import attempt from '../functions/attempt';
import useIsAdmin from '../functions/useIsAdmin';

type ChannelListProps = {
  channelList: ChannelType[] | undefined;
  refreshChannelList: (refresh: boolean) => void;
};

const ChannelList = ({ channelList, refreshChannelList }: ChannelListProps) => {
  const isAdmin = useIsAdmin();
  const { userConfig } = useUserConfigStore();
  const viewStyle = userConfig.view_style_channel === 'list' ? 'list' : 'grid';

  if (!channelList) {
    return <LoadingIndicator />;
  }
  if (channelList.length === 0) {
    return <p className="ux-empty-state">No channels match.</p>;
  }

  return (
    <div className={`channel-list ${viewStyle}`}>
      {channelList.map(channel => {
        const archived = channel.source === 'archive';
        const downloaded = channel.counts?.downloaded;
        return (
          <article key={channel.channel_id} className="channel-item">
            <Link
              to={Routes.Channel(channel.channel_id)}
              className="channel-avatar"
              tabIndex={-1}
              aria-hidden="true"
            >
              <ChannelIcon channelThumbUrl={channel.channel_thumb_url} />
            </Link>
            <div className="channel-item-text">
              <h3 className="video-title">
                <Link to={Routes.Channel(channel.channel_id)}>{channel.channel_name}</Link>
              </h3>
              <p className="video-meta">
                {downloaded !== undefined && (
                  <span>
                    {formatNumbers(downloaded)} video{downloaded === 1 ? '' : 's'}
                  </span>
                )}
                {!archived && channel.channel_subs !== null && (
                  <span>
                    {formatNumbers(channel.channel_subs, { notation: 'compact' })} subscribers
                  </span>
                )}
              </p>
            </div>
            {isAdmin && !archived && (
              <button
                type="button"
                className={channel.channel_subscribed ? '' : 'primary'}
                aria-label={`${channel.channel_subscribed ? 'Unsubscribe from' : 'Subscribe to'} ${channel.channel_name}`}
                onClick={() =>
                  attempt(async () => {
                    await updateChannelSubscription(
                      channel.channel_id,
                      !channel.channel_subscribed,
                    );
                    refreshChannelList(true);
                  })
                }
              >
                {channel.channel_subscribed ? 'Unsubscribe' : 'Subscribe'}
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
};

export default ChannelList;
