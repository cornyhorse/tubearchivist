import APIClient from '../../functions/APIClient';

type EmbyTagsResponse = {
  tags: string[];
};

/** the Emby tag names to offer on channels and playlists */
const loadEmbyTags = async () => {
  return APIClient<EmbyTagsResponse>('/api/emby/tags/');
};

export default loadEmbyTags;
