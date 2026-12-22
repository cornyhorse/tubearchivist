import { Link } from 'react-router-dom';
import { VideoNavResponseType } from '../api/loader/loadVideoNav';
import Routes from '../configuration/routes/RouteList';
import ToggleConfig from './ToggleConfig';
import VideoThumbnail from './VideoThumbnail';

type PlaylistNavProps = {
  nav: VideoNavResponseType;
  autoplay: boolean;
  onAutoplayChange: (on: boolean) => void;
};

/** the video before and after this one in a playlist */
const PlaylistNav = ({ nav, autoplay, onAutoplayChange }: PlaylistNavProps) => {
  const { playlist_meta: meta, playlist_previous: previous, playlist_next: next } = nav;
  const neighbours = [
    { label: 'Next', item: next },
    { label: 'Previous', item: previous },
  ];

  return (
    <section className="side-section" aria-label={`Playlist ${meta.playlist_name}`}>
      <h2>
        <Link to={Routes.Playlist(meta.playlist_id)}>{meta.playlist_name}</Link>
      </h2>
      <p className="ux-muted">
        Video {Number(meta.current_idx) + 1} of this playlist
        {meta.playlist_channel && ` by ${meta.playlist_channel}`}
      </p>
      <ToggleConfig
        name={`playlist-autoplay-${meta.playlist_id}`}
        text="Play the next one automatically"
        value={autoplay}
        updateCallback={(_, checked) => onAutoplayChange(checked)}
      />
      <ul className="side-list">
        {neighbours.map(
          ({ label, item }) =>
            item && (
              <li key={label}>
                <Link to={Routes.Video(item.youtube_id)}>
                  <VideoThumbnail videoThumbUrl={item.vid_thumb} />
                  <span>
                    <span className="ux-muted">{label}</span>
                    <span className="side-title">{item.title}</span>
                  </span>
                </Link>
              </li>
            ),
        )}
      </ul>
    </section>
  );
};

export default PlaylistNav;
