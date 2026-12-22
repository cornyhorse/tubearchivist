import { beforeEach, describe, expect, it, vi } from 'vitest';
import loadAllChannels from './loadAllChannels';

const channelList = vi.fn();
vi.mock('./loadChannelList', () => ({ default: (query: unknown) => channelList(query) }));

const page = (size: number) => ({ data: { data: Array.from({ length: size }, () => ({})) } });

describe('loadAllChannels', () => {
  beforeEach(() => channelList.mockReset());

  it('asks for no more than the server allows and goes on until the last page', async () => {
    channelList.mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(20));
    expect(await loadAllChannels()).toHaveLength(120);
    expect(channelList.mock.calls.map(([query]) => [query.page, query.pageSize])).toEqual([
      [1, 100],
      [2, 100],
    ]);
  });

  it('stops at an empty page', async () => {
    channelList.mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(0));
    expect(await loadAllChannels()).toHaveLength(100);
  });
});
