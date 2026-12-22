import { useCallback } from 'react';
import { useOutletContext } from 'react-router-dom';
import { ChannelOutletContextType } from './ChannelBase';
import PlaylistList from '../components/PlaylistList';
import Pagination from '../components/Pagination';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import loadPlaylistList from '../api/loader/loadPlaylistList';
import updateUserConfig, { UserConfigType } from '../api/actions/updateUserConfig';
import { useUserConfigStore } from '../stores/UserConfigStore';
import attempt from '../functions/attempt';
import useLoad from '../functions/useLoad';
import LoadError from '../components/LoadError';
import { FilterChips, ViewToggle } from '../components/ux/Controls';

const ChannelPlaylist = () => {
  const { userConfig, setUserConfig } = useUserConfigStore();
  const { currentPage, setCurrentPage, channel } = useOutletContext() as ChannelOutletContextType;
  const channelId = channel.channel_id;

  const showSubedOnly = userConfig.show_subed_only_playlists;
  const {
    data: playlists,
    error,
    reload,
  } = useLoad(
    useCallback(
      async () =>
        (
          await loadPlaylistList({
            channel: channelId,
            subscribed: showSubedOnly,
            page: currentPage,
          })
        ).data,
      [channelId, showSubedOnly, currentPage],
    ),
    { key: channelId },
  );
  const pagination = playlists?.paginate;

  const update = (config: Partial<UserConfigType>) =>
    attempt(async () => {
      const { data } = await updateUserConfig(config);
      if (data) setUserConfig(data);
    });

  return (
    <>
      <title>{`TA | Channel: Playlists of ${channel.channel_name}`}</title>
      <ScrollToTopOnNavigate />
      <div className="boxed-content">
        <div className="ux-filterbar">
          <FilterChips
            label="Show"
            options={[
              { value: 'all', label: 'All' },
              { value: 'true', label: 'Subscribed' },
              { value: 'false', label: 'Not subscribed' },
            ]}
            value={showSubedOnly === null ? 'all' : String(showSubedOnly)}
            onChange={value =>
              update({ show_subed_only_playlists: value === 'all' ? null : value === 'true' })
            }
          />
          <ViewToggle
            views={['grid', 'list']}
            value={userConfig.view_style_playlist === 'list' ? 'list' : 'grid'}
            onChange={view => update({ view_style_playlist: view })}
          />
        </div>
        <LoadError error={error} retry={reload} />
        {!(error && !playlists) && (
          <PlaylistList playlistList={playlists?.data} setRefresh={reload} />
        )}
        {pagination && <Pagination pagination={pagination} setPage={setCurrentPage} />}
      </div>
    </>
  );
};

export default ChannelPlaylist;
