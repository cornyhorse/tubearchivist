import { FormEvent, useCallback, useState } from 'react';
import { editMusic, getMusic, MusicAlbumDetail, MusicTrack } from '../../api/ux/client';
import errorText from '../../functions/errorText';
import formatDate from '../../functions/formatDates';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';
import LoadingIndicator from '../LoadingIndicator';
import DataTable, { Column } from '../ux/DataTable';
import Modal from '../ux/Modal';
import { editsOf, formOf, originalOfAlbum, SEPARATOR } from './metadata';
import MetadataFields from './MetadataFields';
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
        {track.edits.title || track.title}
      </a>
    ),
  },
  {
    key: 'artist',
    header: 'Artist',
    render: track => track.edits.artists?.join(SEPARATOR) || track.artist,
  },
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

type EditAlbumProps = { album: MusicAlbumDetail; onDone: () => void };

/** change the metadata while TA has the songs */
const EditAlbum = ({ album, onDone }: EditAlbumProps) => {
  const original = originalOfAlbum(album);
  const before = {
    album: album.edits,
    tracks: album.tracks.map(({ youtube_id, edits }) => ({ ...edits, youtube_id })),
  };
  const [form, setForm] = useState(() => formOf(original, before));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await editMusic(album.id, editsOf(form, original, before));
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
      return;
    }
    onDone();
  };

  return (
    <form onSubmit={save}>
      <MetadataFields original={original} form={form} onChange={setForm} />
      {error && (
        <p className="ux-error-text" role="alert">
          {error}
        </p>
      )}
      <div className="button-box">
        <button type="submit" disabled={busy}>
          Save
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
};

type AlbumDialogProps = {
  id: number;
  title: string;
  onClose: () => void;
  onChanged: () => void;
};

/** the songs of one album, as the record has them */
const AlbumDialog = ({ id, title, onClose, onChanged }: AlbumDialogProps) => {
  const [editing, setEditing] = useState(false);
  const {
    data: album,
    error,
    reload,
  } = useLoad(useCallback(async () => (await getMusic(id)).data, [id]));

  return (
    <Modal title={title} onClose={onClose} wide>
      <LoadError error={error} retry={reload} />
      {!album && !error && <LoadingIndicator />}
      {album && !editing && (
        <>
          <DataTable
            caption={`Songs of ${title}`}
            rows={album.tracks}
            columns={COLUMNS}
            rowKey={track => track.youtube_id}
          />
          {album.editable && (
            <div className="button-box">
              <button type="button" onClick={() => setEditing(true)}>
                Edit metadata
              </button>
              <span className="ux-muted">Until utunes has the songs</span>
            </div>
          )}
        </>
      )}
      {album && editing && (
        <EditAlbum
          album={album}
          onDone={() => {
            setEditing(false);
            reload();
            onChanged();
          }}
        />
      )}
    </Modal>
  );
};

export default AlbumDialog;
