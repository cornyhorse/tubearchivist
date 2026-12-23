import { useCallback } from 'react';
import { getMusic, MusicTrack } from '../../api/ux/client';
import formatDate from '../../functions/formatDates';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';
import LoadingIndicator from '../LoadingIndicator';
import DataTable, { Column } from '../ux/DataTable';
import Modal from '../ux/Modal';
import { TRACK_LABEL } from './musicText';

const COLUMNS: Column<MusicTrack>[] = [
  { key: 'position', header: '#', className: 'ux-num', render: track => track.position },
  {
    key: 'title',
    header: 'Song',
    className: 'ux-col-title',
    render: track => (
      <a
        href={`https://music.youtube.com/watch?v=${track.youtube_id}`}
        target="_blank"
        rel="noreferrer"
      >
        {track.title}
      </a>
    ),
  },
  { key: 'artist', header: 'Artist', render: track => track.artist },
  {
    key: 'downloaded',
    header: 'Downloaded',
    render: track => (track.downloaded_at ? formatDate(track.downloaded_at) : 'Never'),
  },
  {
    key: 'status',
    header: 'Status',
    render: track => (
      <span className={track.status === 'failed' ? 'ux-failed' : undefined}>
        {TRACK_LABEL[track.status]}
        {track.message && `: ${track.message}`}
        {track.landed_as && (
          <>
            <br />
            <span className="ux-muted">{track.landed_as}</span>
          </>
        )}
      </span>
    ),
  },
];

type AlbumDialogProps = { id: number; title: string; onClose: () => void };

/** the songs of one album, as the record has them */
const AlbumDialog = ({ id, title, onClose }: AlbumDialogProps) => {
  const {
    data: album,
    error,
    reload,
  } = useLoad(useCallback(async () => (await getMusic(id)).data, [id]));

  return (
    <Modal title={title} onClose={onClose} wide>
      <LoadError error={error} retry={reload} />
      {!album && !error && <LoadingIndicator />}
      {album && (
        <DataTable
          caption={`Songs of ${title}`}
          rows={album.tracks}
          columns={COLUMNS}
          rowKey={track => track.youtube_id}
        />
      )}
    </Modal>
  );
};

export default AlbumDialog;
