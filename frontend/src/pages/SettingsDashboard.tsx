import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import SettingsNavigation from '../components/SettingsNavigation';
import Notifications from '../components/Notifications';
import LoadingIndicator from '../components/LoadingIndicator';
import BarChart from '../components/BarChart';
import DataTable from '../components/ux/DataTable';
import { Tabs } from '../components/ux/Controls';
import Routes from '../configuration/routes/RouteList';
import loadStatsVideo, { VideoStatsType } from '../api/loader/loadStatsVideo';
import loadStatsChannel, { ChannelStatsType } from '../api/loader/loadStatsChannel';
import loadStatsPlaylist, { PlaylistStatsType } from '../api/loader/loadStatsPlaylist';
import loadStatsDownload, { DownloadStatsType } from '../api/loader/loadStatsDownload';
import loadStatsWatchProgress, {
  WatchProgressStatsType,
} from '../api/loader/loadStatsWatchProgress';
import loadStatsDownloadHistory, {
  DownloadHistoryStatsType,
} from '../api/loader/loadStatsDownloadHistory';
import loadStatsBiggestChannels, {
  BiggestChannelsStatsType,
} from '../api/loader/loadStatsBiggestChannels';
import { FileSizeUnits } from '../api/actions/updateUserConfig';
import { ApiResponseType } from '../functions/APIClient';
import formatDate from '../functions/formatDates';
import formatDuration from '../functions/formatDuration';
import formatNumbers from '../functions/formatNumbers';
import humanFileSize from '../functions/humanFileSize';
import { useUserConfigStore } from '../stores/UserConfigStore';

/** undefined while loading, null when it couldn't be loaded */
type Stat<T> = T | null | undefined;

const useStat = <T,>(load: () => Promise<ApiResponseType<T>>): Stat<T> => {
  const [stat, setStat] = useState<Stat<T>>();
  // each loader is a constant; one that fails leaves the others alone
  const [loader] = useState(() => load);
  useEffect(() => {
    loader().then(
      ({ data }) => setStat(data ?? null),
      () => setStat(null),
    );
  }, [loader]);
  return stat;
};

const loadByCount = () => loadStatsBiggestChannels('doc_count');
const loadByDuration = () => loadStatsBiggestChannels('duration');
const loadBySize = () => loadStatsBiggestChannels('media_size');

const Section = <T,>({
  title,
  stat,
  controls,
  children,
}: {
  title: string;
  /** stay in place while the figures load */
  controls?: ReactNode;
  stat: Stat<T>;
  children: (data: T) => ReactNode;
}) => (
  <section className="dashboard-section">
    <h2>{title}</h2>
    {controls}
    {stat === undefined && <LoadingIndicator />}
    {stat === null && <p className="ux-muted">This couldn’t be loaded.</p>}
    {stat !== undefined && stat !== null && children(stat)}
  </section>
);

const Figure = ({ label, value, note }: { label: string; value?: string; note?: ReactNode }) => (
  <div className="key-figure">
    <dt>{label}</dt>
    <dd>
      <span className="key-figure-value">{value ?? '–'}</span>
      {note && <span className="ux-muted">{note}</span>}
    </dd>
  </div>
);

/** how many are checked, and how many YouTube no longer has */
const sourceNote = (stats: ChannelStatsType | PlaylistStatsType) => {
  const gone = (stats.doc_count ?? 0) - (stats.active_true ?? 0);
  const subscribed = `${formatNumbers(stats.subscribed_true ?? 0)} subscribed`;
  return gone > 0 ? `${subscribed}, ${formatNumbers(gone)} no longer on YouTube` : subscribed;
};

type BiggestBy = 'media_size' | 'duration' | 'doc_count';

const SettingsDashboard = () => {
  const { userConfig } = useUserConfigStore();
  const [biggestBy, setBiggestBy] = useState<BiggestBy>('media_size');

  const videos: Stat<VideoStatsType> = useStat(loadStatsVideo);
  const channels: Stat<ChannelStatsType> = useStat(loadStatsChannel);
  const playlists: Stat<PlaylistStatsType> = useStat(loadStatsPlaylist);
  const downloads: Stat<DownloadStatsType> = useStat(loadStatsDownload);
  const watch: Stat<WatchProgressStatsType> = useStat(loadStatsWatchProgress);
  const history: Stat<DownloadHistoryStatsType> = useStat(loadStatsDownloadHistory);
  const biggest: Record<BiggestBy, Stat<BiggestChannelsStatsType>> = {
    media_size: useStat(loadBySize),
    duration: useStat(loadByDuration),
    doc_count: useStat(loadByCount),
  };

  const size = (bytes: number) =>
    humanFileSize(bytes, userConfig.file_size_unit === FileSizeUnits.Metric);
  const videoCount = (count: number) => `${formatNumbers(count)} video${count === 1 ? '' : 's'}`;

  const channelValue = {
    media_size: size,
    duration: formatDuration,
    doc_count: videoCount,
  }[biggestBy];

  const watchedShare = watch?.watched?.progress ?? 0;

  return (
    <>
      <title>TA | Dashboard</title>
      <div className="boxed-content">
        <SettingsNavigation />
        <Notifications pageName={'all'} />
        <div className="title-bar">
          <h1>Your archive</h1>
        </div>

        <dl className="key-figures">
          <Figure
            label="Videos"
            value={videos ? formatNumbers(videos.doc_count ?? 0) : undefined}
            note={
              videos?.active_false?.doc_count
                ? `${formatNumbers(videos.active_false.doc_count)} no longer on YouTube`
                : undefined
            }
          />
          <Figure
            label="Storage"
            value={videos ? size(videos.media_size ?? 0) : undefined}
            note={videos && 'of video files'}
          />
          <Figure
            label="Playing time"
            value={videos ? formatDuration(videos.duration ?? 0) : undefined}
          />
          <Figure
            label="Channels"
            value={channels ? formatNumbers(channels.doc_count ?? 0) : undefined}
            note={channels && sourceNote(channels)}
          />
          <Figure
            label="Playlists"
            value={playlists ? formatNumbers(playlists.doc_count ?? 0) : undefined}
            note={playlists && sourceNote(playlists)}
          />
          <Figure
            label="Waiting to download"
            value={downloads ? formatNumbers(downloads.pending ?? 0) : undefined}
            note={
              downloads &&
              `${formatNumbers(downloads.pending_videos ?? 0)} videos, ${formatNumbers(
                downloads.pending_shorts ?? 0,
              )} shorts, ${formatNumbers(downloads.pending_streams ?? 0)} streams`
            }
          />
        </dl>

        <div className="dashboard-grid">
          <Section title="Downloaded in the past week" stat={history}>
            {days =>
              days.length === 0 ? (
                <p className="ux-muted">Nothing was downloaded.</p>
              ) : (
                <BarChart
                  caption="Videos downloaded per day"
                  labelHeader="Day"
                  valueHeader="Videos"
                  bars={days.map(({ date, count, media_size }) => ({
                    key: date,
                    label: formatDate(date),
                    value: count,
                    text: formatNumbers(count),
                    detail: size(media_size),
                  }))}
                />
              )
            }
          </Section>

          <Section title="Watched" stat={watch}>
            {({ watched, unwatched }) => (
              <>
                <div className="watch-meter" aria-hidden="true">
                  <span style={{ width: `${watchedShare * 100}%` }} />
                </div>
                <p>
                  <strong>{Math.round(watchedShare * 100)}%</strong> of the playing time
                </p>
                <dl className="ux-facts">
                  <dt>Watched</dt>
                  <dd>
                    {videoCount(watched?.items ?? 0)}, {formatDuration(watched?.duration ?? 0)}
                  </dd>
                  <dt>Not watched</dt>
                  <dd>
                    {videoCount(unwatched?.items ?? 0)}, {formatDuration(unwatched?.duration ?? 0)}
                  </dd>
                </dl>
              </>
            )}
          </Section>

          <Section
            title="Biggest channels"
            stat={biggest[biggestBy]}
            controls={
              <Tabs
                label="Measure channels by"
                value={biggestBy}
                onChange={setBiggestBy}
                tabs={[
                  { value: 'media_size', label: 'Storage' },
                  { value: 'duration', label: 'Playing time' },
                  { value: 'doc_count', label: 'Videos' },
                ]}
              />
            }
          >
            {rows => (
              <>
                {rows.length === 0 && <p className="ux-muted">No channels yet.</p>}
                <BarChart
                  caption="Biggest channels"
                  labelHeader="Channel"
                  valueHeader="Size"
                  bars={rows.map(row => ({
                    key: row.id,
                    label: <Link to={Routes.Channel(row.id)}>{row.name}</Link>,
                    value: row[biggestBy],
                    text: channelValue(row[biggestBy]),
                    detail: `${videoCount(row.doc_count)}, ${formatDuration(row.duration)}, ${size(
                      row.media_size,
                    )}`,
                  }))}
                />
              </>
            )}
          </Section>

          <Section title="By kind" stat={videos}>
            {data => (
              <DataTable
                caption="Videos by kind"
                rowKey={row => row.label}
                rows={[
                  { label: 'Videos', totals: data.type_videos },
                  { label: 'Shorts', totals: data.type_shorts },
                  { label: 'Livestreams', totals: data.type_streams },
                  { label: 'All, still on YouTube', totals: data.active_true },
                  { label: 'All, no longer on YouTube', totals: data.active_false },
                ]}
                columns={[
                  { key: 'label', header: 'Kind', render: row => row.label },
                  {
                    key: 'count',
                    header: 'Number',
                    className: 'ux-num',
                    render: row => formatNumbers(row.totals?.doc_count ?? 0),
                  },
                  {
                    key: 'size',
                    header: 'Storage',
                    className: 'ux-num',
                    render: row => size(row.totals?.media_size ?? 0),
                  },
                  {
                    key: 'duration',
                    header: 'Playing time',
                    className: 'ux-num',
                    render: row => formatDuration(row.totals?.duration ?? 0),
                  },
                ]}
              />
            )}
          </Section>
        </div>
      </div>
    </>
  );
};

export default SettingsDashboard;
