import { NavLink, Outlet, useOutletContext, useParams } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import { OutletContextType } from './Base';
import Notifications from '../components/Notifications';
import { useCallback, useState } from 'react';
import ChannelBanner from '../components/ChannelBanner';
import ChannelOverview from '../components/ChannelOverview';
import LoadError from '../components/LoadError';
import LoadingIndicator from '../components/LoadingIndicator';
import loadChannelNav from '../api/loader/loadChannelNav';
import loadChannelById, { ChannelResponseType } from '../api/loader/loadChannelById';
import useIsAdmin from '../functions/useIsAdmin';
import useLoad from '../functions/useLoad';
import NotFound from './NotFound';
import loadDefaultDownloadRule from '../api/loader/loadDownloadRule';
import { NumberingBadge, RuleBadge } from '../components/ux/Badges';
import EmbyShowSelect, { EMBY_SHOW_HELP } from '../components/ux/EmbyShowSelect';
import AutoDownloadSwitch, { AUTO_DOWNLOAD_HELP } from '../components/ux/AutoDownloadSwitch';
import EmbyTagsSelect, { EMBY_TAGS_HELP } from '../components/ux/EmbyTagsSelect';
import useEmbyTags from '../functions/useEmbyTags';

type ChannelParams = {
  channelId: string;
};

export type ChannelOutletContextType = OutletContextType & {
  channel: ChannelResponseType;
  /** load the channel again after a change */
  reloadChannel: () => void;
  startNotification: boolean;
  setStartNotification: (status: boolean) => void;
};

const ChannelBase = () => {
  const { channelId } = useParams() as ChannelParams;
  const { currentPage, setCurrentPage } = useOutletContext() as OutletContextType;
  const isAdmin = useIsAdmin();
  const embyTags = useEmbyTags();

  const [startNotification, setStartNotification] = useState(false);

  const {
    data: channel,
    error,
    reload: reloadChannel,
  } = useLoad(
    useCallback(async () => (await loadChannelById(channelId)).data, [channelId]),
    { key: channelId },
  );
  const { data: channelNav } = useLoad(
    useCallback(async () => (await loadChannelNav(channelId)).data, [channelId]),
    { key: channelId },
  );
  const { data: defaultRule } = useLoad(
    useCallback(async () => (isAdmin ? (await loadDefaultDownloadRule()).data : null), [isAdmin]),
  );
  const { has_streams, has_shorts, has_playlists, has_pending, has_ignored } = channelNav || {};

  if (error?.status === 404) {
    return <NotFound failType="channel" />;
  }

  if (!channel) {
    return (
      <div className="boxed-content">
        {error ? <LoadError error={error} retry={reloadChannel} /> : <LoadingIndicator />}
      </div>
    );
  }

  const tabs = [
    { to: Routes.ChannelVideo(channelId), label: 'Videos', show: true },
    { to: Routes.ChannelStream(channelId), label: 'Livestreams', show: has_streams },
    { to: Routes.ChannelShorts(channelId), label: 'Shorts', show: has_shorts },
    { to: Routes.ChannelPlaylist(channelId), label: 'Playlists', show: has_playlists },
    { to: Routes.ChannelAbout(channelId), label: 'About', show: true },
    {
      to: Routes.DownloadsByChannelId(channelId),
      label: 'Found videos',
      show: has_pending && isAdmin,
    },
    { to: Routes.IgnoredByChannelId(channelId), label: 'Ignored', show: has_ignored && isAdmin },
  ];

  return (
    <>
      <div className="boxed-content">
        <div className="channel-banner">
          <ChannelBanner channelBannerUrl={channel.channel_banner_url} />
        </div>
        <ChannelOverview
          channelId={channelId}
          channelname={channel.channel_name}
          channelSubs={channel.channel_subs}
          channelSubscribed={channel.channel_subscribed}
          channelThumbUrl={channel.channel_thumb_url}
          archived={channel.source === 'archive'}
          heading
          setRefresh={reloadChannel}
        />
        <LoadError error={error} retry={reloadChannel} />
        <div className="ux-header-badges">
          <span className="ux-badge-label">Rule</span>
          <RuleBadge
            channelId={channelId}
            channelName={channel.channel_name}
            rule={channel.download_rule}
            defaultRule={defaultRule}
            canEdit={isAdmin}
            onSaved={reloadChannel}
          />
          <span className="ux-badge-label">Emby numbering</span>
          <NumberingBadge
            kind="channel"
            id={channelId}
            name={channel.channel_name}
            value={channel.emby_numbering}
            options={['date', 'year_frozen', 'absolute_frozen']}
            canEdit={isAdmin}
            onSaved={reloadChannel}
          />
          <span className="ux-badge-label" title={EMBY_SHOW_HELP}>
            Emby show
          </span>
          <EmbyShowSelect
            id={channelId}
            name={channel.channel_name}
            value={channel.emby_show}
            canEdit={isAdmin}
            onSaved={reloadChannel}
          />
          <span className="ux-badge-label" title={AUTO_DOWNLOAD_HELP}>
            Auto-download
          </span>
          <AutoDownloadSwitch
            kind="channel"
            id={channelId}
            name={channel.channel_name}
            value={channel.auto_download}
            canEdit={isAdmin}
            onSaved={reloadChannel}
          />
          <span className="ux-badge-label" title={EMBY_TAGS_HELP}>
            Visible to
          </span>
          <EmbyTagsSelect
            kind="channel"
            id={channelId}
            name={channel.channel_name}
            value={channel.emby_tags}
            knownTags={embyTags}
            canEdit={isAdmin}
            onSaved={reloadChannel}
          />
        </div>
        <nav className="page-tabs" aria-label={channel.channel_name}>
          {tabs
            .filter(tab => tab.show)
            .map(tab => (
              <NavLink key={tab.to} to={tab.to} end>
                {tab.label}
              </NavLink>
            ))}
        </nav>

        <Notifications
          pageName="channel"
          includeReindex={true}
          update={startNotification}
          setShouldRefresh={() => setStartNotification(false)}
        />
      </div>

      <Outlet
        context={
          {
            currentPage,
            setCurrentPage,
            channel,
            reloadChannel,
            startNotification,
            setStartNotification,
          } satisfies ChannelOutletContextType
        }
      />
    </>
  );
};

export default ChannelBase;
