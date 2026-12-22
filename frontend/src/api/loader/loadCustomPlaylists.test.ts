import { expect, it, vi } from 'vitest';
import loadCustomPlaylists from './loadCustomPlaylists';

const list = vi.fn();
vi.mock('./loadPlaylistList', () => ({ default: (args: unknown) => list(args) }));

it('reads every page of your own playlists', async () => {
  list.mockImplementation(async ({ page }: { page: number }) => ({
    data: { data: [{ playlist_id: `p${page}` }], paginate: { last_page: page < 3 ? 3 : false } },
  }));
  expect((await loadCustomPlaylists()).map(playlist => playlist.playlist_id)).toEqual([
    'p1',
    'p2',
    'p3',
  ]);
  expect(list).toHaveBeenCalledWith({ type: 'custom', page: 1 });
  expect(list).toHaveBeenCalledTimes(3);
});
