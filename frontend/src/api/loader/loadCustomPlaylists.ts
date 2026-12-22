import { PlaylistType } from './loadPlaylistById';
import loadPlaylistList from './loadPlaylistList';

/** every playlist made here, however many pages that takes */
const loadCustomPlaylists = async (): Promise<PlaylistType[]> => {
  const playlists: PlaylistType[] = [];
  for (let page = 1; ; page++) {
    const { data } = await loadPlaylistList({ type: 'custom', page });
    playlists.push(...(data?.data ?? []));
    if (page >= (Number(data?.paginate?.last_page) || 0)) return playlists;
  }
};

export default loadCustomPlaylists;
