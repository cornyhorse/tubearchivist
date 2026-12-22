import { Link, useSearchParams } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import Icon from './ux/Icon';
import Highlighted from './Highlighted';
import VideoThumbnail from './VideoThumbnail';

export type SubtitleListType = {
  subtitle_index: number;
  subtitle_line: string;
  subtitle_start: string;
  subtitle_fragment_id: string;
  subtitle_end: string;
  youtube_id: string;
  title: string;
  subtitle_channel: string;
  subtitle_channel_id: string;
  subtitle_last_refresh: number;
  subtitle_lang: string;
  subtitle_source: string;
  vid_thumb_url: string;
  _index: string;
  _score: number;
};

type SubtitleListProps = {
  subtitleList: SubtitleListType[] | undefined;
};

const withoutFraction = (time: string) => time.split('.')[0] || '00:00:00';

/** what was said, with the matching words marked by the server; plays from that moment */
const SubtitleList = ({ subtitleList }: SubtitleListProps) => {
  const [, setSearchParams] = useSearchParams();

  return (
    <ul className="subtitle-results">
      {subtitleList?.map(subtitle => {
        const start = withoutFraction(subtitle.subtitle_start);
        const moment = Routes.VideoAtTimestamp(subtitle.youtube_id, start);
        return (
          <li key={subtitle.subtitle_fragment_id}>
            <Link
              to={moment}
              className="video-thumb"
              aria-label={`Play ${subtitle.title} from ${start}`}
              onClick={event => {
                // let the browser open a new tab or window when asked to
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                setSearchParams(params => {
                  const next = new URLSearchParams(params);
                  next.set('videoId', subtitle.youtube_id);
                  next.set('t', start);
                  return next;
                });
              }}
            >
              <VideoThumbnail videoThumbUrl={subtitle.vid_thumb_url} />
              <span className="video-play">
                <Icon name="play" size={28} />
              </span>
              <span className="ux-duration">{start}</span>
            </Link>
            <div>
              <p className="subtitle-line">
                <Highlighted>{subtitle.subtitle_line}</Highlighted>
              </p>
              <p className="video-title">
                <Link to={moment}>{subtitle.title}</Link>
              </p>
              <p className="video-meta">
                <Link to={Routes.Channel(subtitle.subtitle_channel_id)}>
                  {subtitle.subtitle_channel}
                </Link>
                <span>
                  {start}–{withoutFraction(subtitle.subtitle_end)}
                </span>
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export default SubtitleList;
