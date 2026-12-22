import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { ChannelOutletContextType } from './ChannelBase';
import PlaylistList from '../components/PlaylistList';
import Pagination from '../components/Pagination';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import loadPlaylistList, { PlaylistsResponseType } from '../api/loader/loadPlaylistList';
import updateUserConfig, { UserConfigType } from '../api/actions/updateUserConfig';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { ApiResponseType } from '../functions/APIClient';
import { FilterChips, ViewToggle } from '../components/ux/Controls';

const ChannelPlaylist = () => {
  const { userConfig, setUserConfig } = useUserConfigStore();
  const { currentPage, setCurrentPage, channel } = useOutletContext() as ChannelOutletContextType;
  const channelId = channel.channel_id;

  const [refreshPlaylists, setRefreshPlaylists] = useState(false);
  const [playlistsResponse, setPlaylistsResponse] =
    useState<ApiResponseType<PlaylistsResponseType>>();

  const playlistList = playlistsResponse?.data?.data;
  const pagination = playlistsResponse?.data?.paginate;
  const showSubedOnly = userConfig.show_subed_only_playlists;

  const update = async (config: Partial<UserConfigType>) => {
    const { data } = await updateUserConfig(config);
    if (data) setUserConfig(data);
  };

  useEffect(() => {
    (async () => {
      const playlists = await loadPlaylistList({
        channel: channelId,
        subscribed: showSubedOnly,
        page: currentPage,
      });

      setPlaylistsResponse(playlists);
      setRefreshPlaylists(false);
    })();
  }, [channelId, refreshPlaylists, showSubedOnly, currentPage]);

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
        <PlaylistList playlistList={playlistList} setRefresh={setRefreshPlaylists} />
        {pagination && <Pagination pagination={pagination} setPage={setCurrentPage} />}
      </div>
    </>
  );
};

export default ChannelPlaylist;
