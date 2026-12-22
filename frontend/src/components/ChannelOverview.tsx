import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import updateChannelSubscription from '../api/actions/updateChannelSubscription';
import formatNumbers from '../functions/formatNumbers';
import ChannelIcon from './ChannelIcon';
import attempt from '../functions/attempt';
import useIsAdmin from '../functions/useIsAdmin';
import CheckSourceButton from './CheckSourceButton';

type ChannelOverviewProps = {
  channelId: string;
  channelname: string;
  channelSubs: number;
  channelSubscribed: boolean;
  channelThumbUrl: string;
  /** an archived channel has no subscribers and can't be subscribed */
  archived?: boolean;
  /** the channel's own pages show its name as the page heading */
  heading?: boolean;
  setRefresh: (status: boolean) => void;
};

/** avatar, name, subscribers, and for admins the subscribe button */
const ChannelOverview = ({
  channelId,
  channelSubs,
  channelSubscribed,
  channelname,
  channelThumbUrl,
  archived = false,
  heading = false,
  setRefresh,
}: ChannelOverviewProps) => {
  const isAdmin = useIsAdmin();
  const name = <Link to={Routes.Channel(channelId)}>{channelname}</Link>;

  return (
    <div className="channel-overview">
      <Link
        to={Routes.Channel(channelId)}
        className="channel-avatar"
        tabIndex={-1}
        aria-hidden="true"
      >
        <ChannelIcon channelThumbUrl={channelThumbUrl} />
      </Link>
      <div className="channel-overview-text">
        {heading ? <h1>{name}</h1> : <p className="channel-name">{name}</p>}
        {!archived && channelSubs !== null && (
          <p className="ux-muted">{formatNumbers(channelSubs)} Subscribers</p>
        )}
      </div>
      {isAdmin && !archived && (
        <div className="channel-overview-actions">
          <button
            type="button"
            className={channelSubscribed ? '' : 'primary'}
            title={
              channelSubscribed
                ? `Unsubscribe from ${channelname}`
                : `Check ${channelname} for new videos on the schedule`
            }
            onClick={() =>
              attempt(async () => {
                await updateChannelSubscription(channelId, !channelSubscribed);
                setRefresh(true);
              })
            }
          >
            {channelSubscribed ? 'Unsubscribe' : 'Subscribe'}
          </button>
          <CheckSourceButton kind="channel" id={channelId} name={channelname} />
        </div>
      )}
    </div>
  );
};

export default ChannelOverview;
