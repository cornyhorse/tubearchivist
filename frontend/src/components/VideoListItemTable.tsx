import { useState } from 'react';
import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import { StreamType, VideoType } from '../pages/Home';
import humanFileSize from '../functions/humanFileSize';
import formatDate from '../functions/formatDates';
import { FileSizeUnits } from '../api/actions/updateUserConfig';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { useVideoSelectionStore } from '../stores/VideoSelectionStore';
import bitsToBytes from '../functions/bitsToBytes';
import DataTable, { Column } from './ux/DataTable';
import { WatchedToggle } from './home/VideoBits';

const FILE_COLUMNS_KEY = 'ta-table-file-details';

const TYPE_NAMES: Record<string, string> = {
  videos: 'Video',
  streams: 'Livestream',
  shorts: 'Short',
};

const stream = (video: VideoType, type: 'video' | 'audio'): StreamType | undefined =>
  video.streams?.find(item => item.type === type);

type VideoListItemTableProps = {
  videoList: VideoType[];
  refreshVideoList: (refresh: boolean) => void;
};

/** videos as a table; codecs and bitrates only on request */
const VideoListItemTable = ({ videoList, refreshVideoList }: VideoListItemTableProps) => {
  const { userConfig } = useUserConfigStore();
  const { showSelection, selectedVideoIds, setSelectedVideoIds } = useVideoSelectionStore();
  const [fileDetails, setFileDetails] = useState(localStorage.getItem(FILE_COLUMNS_KEY) === 'true');

  const useSiUnits = userConfig.file_size_unit === FileSizeUnits.Metric;
  const bitrate = (item: StreamType | undefined) =>
    item?.bitrate ? `${humanFileSize(bitsToBytes(item.bitrate), useSiUnits)}/s` : '–';

  const columns: Column<VideoType>[] = [
    {
      key: 'title',
      header: 'Title',
      className: 'ux-col-title',
      render: video => <Link to={Routes.Video(video.youtube_id)}>{video.title}</Link>,
    },
    {
      key: 'channel',
      header: 'Channel',
      render: video => (
        <Link to={Routes.Channel(video.channel.channel_id)}>{video.channel.channel_name}</Link>
      ),
    },
    { key: 'published', header: 'Published', render: video => formatDate(video.published) },
    {
      key: 'duration',
      header: 'Length',
      className: 'ux-num',
      render: video => video.player.duration_str,
    },
    {
      key: 'watched',
      header: 'Watched',
      render: video => (
        <WatchedToggle
          key={String(video.player.watched)}
          video={video}
          onChanged={() => refreshVideoList(true)}
        />
      ),
    },
    {
      key: 'size',
      header: 'Size',
      className: 'ux-num',
      render: video => humanFileSize(video.media_size, useSiUnits),
    },
  ];

  if (fileDetails) {
    columns.push(
      {
        key: 'type',
        header: 'Type',
        render: video => TYPE_NAMES[video.vid_type] ?? video.vid_type,
      },
      {
        key: 'resolution',
        header: 'Resolution',
        className: 'ux-num',
        render: video => {
          const item = stream(video, 'video');
          return item?.width && item?.height ? `${item.width}×${item.height}` : '–';
        },
      },
      {
        key: 'video',
        header: 'Video',
        render: video => {
          const item = stream(video, 'video');
          return item ? `${item.codec}, ${bitrate(item)}` : '–';
        },
      },
      {
        key: 'audio',
        header: 'Audio',
        render: video => {
          const item = stream(video, 'audio');
          return item ? `${item.codec}, ${bitrate(item)}` : '–';
        },
      },
    );
  }

  return (
    <div className="video-table">
      <label className="ux-check">
        <input
          type="checkbox"
          checked={fileDetails}
          onChange={event => {
            setFileDetails(event.target.checked);
            localStorage.setItem(FILE_COLUMNS_KEY, String(event.target.checked));
          }}
        />{' '}
        Show file details
      </label>
      <DataTable
        caption="Videos"
        rows={videoList}
        columns={columns}
        rowKey={video => video.youtube_id}
        rowLabel={video => video.title}
        selected={showSelection ? new Set(selectedVideoIds) : undefined}
        onSelectedChange={showSelection ? next => setSelectedVideoIds(Array.from(next)) : undefined}
      />
    </div>
  );
};

export default VideoListItemTable;
