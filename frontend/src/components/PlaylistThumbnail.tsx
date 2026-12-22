import getApiUrl from '../configuration/getApiUrl';
import defaultPlaylistThumbnail from '/img/default-playlist-thumb.jpg';

type PlaylistThumbnailProps = {
  playlistThumbnail: string | undefined;
};

const PlaylistThumbnail = ({ playlistThumbnail }: PlaylistThumbnailProps) => {
  let src = `${getApiUrl()}${playlistThumbnail}`;

  if (playlistThumbnail === undefined) {
    src = defaultPlaylistThumbnail;
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={({ currentTarget }) => {
        currentTarget.onerror = null; // prevents looping
        currentTarget.src = defaultPlaylistThumbnail;
      }}
    />
  );
};

export default PlaylistThumbnail;
