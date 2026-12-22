import { ChannelType } from '../../pages/Channels';
import loadChannelList, { ChannelListQuery } from './loadChannelList';

/** the most channels the server gives in one request */
const PAGE_SIZE = 100;

/** every channel that matches, by name, however many requests that takes */
const loadAllChannels = async (
  query: Omit<ChannelListQuery, 'page' | 'pageSize'> = {},
): Promise<ChannelType[]> => {
  const channels: ChannelType[] = [];
  for (let page = 1; ; page++) {
    const response = await loadChannelList({ sort: 'name', ...query, page, pageSize: PAGE_SIZE });
    const found = response.data?.data ?? [];
    channels.push(...found);
    if (found.length < PAGE_SIZE) return channels;
  }
};

export default loadAllChannels;
