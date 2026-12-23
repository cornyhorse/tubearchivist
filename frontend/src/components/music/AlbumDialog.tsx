import { FormEvent, useCallback, useState } from 'react';
import { checkMusic, editMusic, getMusic, MusicAlbumDetail, MusicTrack } from '../../api/ux/client';
import errorText from '../../functions/errorText';
import formatDate from '../../functions/formatDates';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';
import LoadingIndicator from '../LoadingIndicator';
import DataTable, { Column } from '../ux/DataTable';
import Modal from '../ux/Modal';
import { editsOf, formOf, originalOfAlbum, SEPARATOR } from './metadata';
import MetadataFields from './MetadataFields';
import { approvalText, TRACK_LABEL } from './musicText';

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

type EditAlbumProps = {
  album: MusicAlbumDetail;
  onSaved: (album: MusicAlbumDetail) => void;
  onCancel: () => void;
};

/** change the metadata while TA has the songs, or answer what utunes asked */
const EditAlbum = ({ album, onSaved, onCancel }: EditAlbumProps) => {
  const original = originalOfAlbum(album);
  const before = {
    album: album.edits,
    tracks: album.tracks.map(({ youtube_id, edits }) => ({ ...edits, youtube_id })),
  };
  const [form, setForm] = useState(() => formOf(before, null, album.finished));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const { data } = await editMusic(album.id, editsOf(form, before), form.finished);
      // what it says to the answer; when that doesn't work it's asked in two minutes
      if (album.can_answer) await checkMusic().catch(() => {});
      onSaved(data as MusicAlbumDetail);
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save}>
      <MetadataFields
        original={original}
        form={form}
        onChange={setForm}
        answer={
          album.can_answer
            ? {
                problems: album.problems,
                folders: album.folders,
                library_id: album.finished?.library_id,
              }
            : undefined
        }
      />
      {error && (
        <p className="ux-error-text" role="alert">
          {error}
        </p>
      )}
      <div className="button-box">
        <button type="submit" disabled={busy}>
          {album.can_answer ? 'Send to utunes again' : 'Save'}
        </button>
        <button type="button" onClick={onCancel}>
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
  const [saved, setSaved] = useState<MusicAlbumDetail>();
  const {
    data: loaded,
    error,
    reload,
  } = useLoad(useCallback(async () => (await getMusic(id)).data, [id]));
  // what was loaded is older
  const album = saved ?? loaded;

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
          {approvalText(album) && <p>{approvalText(album)}</p>}
          {album.can_answer && (
            <div className="button-box">
              <button type="button" onClick={() => setEditing(true)}>
                Fill it in here
              </button>
              <span className="ux-muted">Or approve the album in utunes</span>
            </div>
          )}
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
          onCancel={() => setEditing(false)}
          onSaved={answer => {
            if (album.can_answer) {
              // utunes has said something new
              setSaved(undefined);
              reload();
            } else {
              setSaved(answer);
            }
            setEditing(false);
            onChanged();
          }}
        />
      )}
    </Modal>
  );
};

export default AlbumDialog;
