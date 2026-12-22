import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import Linkify from './Linkify';
import VideoThumbnail from './VideoThumbail';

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

/** what was said, with the matching words marked by the server; opens the video at that moment */
const SubtitleList = ({ subtitleList }: SubtitleListProps) => (
  <ul className="subtitle-results">
    {subtitleList?.map(subtitle => {
      const start = withoutFraction(subtitle.subtitle_start);
      const moment = Routes.VideoAtTimestamp(subtitle.youtube_id, start);
      return (
        <li key={subtitle.subtitle_fragment_id}>
          <Link to={moment} className="video-thumb" tabIndex={-1} aria-hidden="true">
            <VideoThumbnail videoThumbUrl={subtitle.vid_thumb_url} />
            <span className="ux-duration">{start}</span>
          </Link>
          <div>
            <p className="subtitle-line">
              <Linkify ignoreLineBreak>{subtitle.subtitle_line}</Linkify>
            </p>
            <p className="video-title">
              <Link to={moment}>{subtitle.title}</Link>
            </p>
            <p className="video-meta">
              <Link to={Routes.Channel(subtitle.subtitle_channel_id)}>
                {subtitle.subtitle_channel}
              </Link>
              <span>at {start}</span>
            </p>
          </div>
        </li>
      );
    })}
  </ul>
);

export default SubtitleList;
