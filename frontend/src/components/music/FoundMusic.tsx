import { FormEvent, useMemo, useState } from 'react';
import { addMusic, MusicPreview } from '../../api/ux/client';
import errorText from '../../functions/errorText';
import { ago, duration } from '../../functions/timeText';
import { editsOf, formOf, originalOfPreview } from './metadata';
import MetadataFields from './MetadataFields';
import { songs } from './musicText';

const KIND_LABEL = { album: 'Album', playlist: 'Playlist', song: 'Song' };

type FoundMusicProps = {
  /** a link, or the id of a release */
  url: string;
  preview: MusicPreview;
  /** what an artist's list says and the link doesn't */
  release?: { label: string; year: number | null };
  onAdded: (title: string) => void;
};

/** what a link is: what of it was downloaded before, its metadata, and downloading it */
const FoundMusic = ({ url, preview, release, onAdded }: FoundMusicProps) => {
  // songs that are added to an album later get the year that the others have
  const year = preview.year ?? release?.year;
  const original = useMemo(() => originalOfPreview(preview), [preview]);
  const [form, setForm] = useState(() => formOf(preview.edits, year));
  const [editing, setEditing] = useState(false);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const owned = preview.library_albums;
  const inLibrary = preview.tracks.filter(track => track.in_library).length;
  const had = preview.tracks.length - preview.new_count;
  const count = again ? preview.tracks.length : preview.new_count;
  const edits = editsOf(form, preview.edits);
  // the year of the artist's list isn't the person's
  const { year: chosenYear, ...others } = edits.album ?? {};
  const isChanged =
    Object.keys(others).length > 0 ||
    !!edits.tracks?.length ||
    (!!chosenYear && chosenYear !== year);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      // exactly what the button says, whatever the library has by now
      const wanted = preview.tracks.filter(
        track => again || !(track.downloaded_at || track.in_library),
      );
      await addMusic(
        url,
        wanted.map(track => track.youtube_id),
        edits,
        form.finished,
      );
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
      return;
    }
    onAdded(preview.title);
  };

  return (
    <article className="ux-music-found" aria-live="polite">
      {preview.cover_url && (
        <img referrerPolicy="no-referrer" src={preview.cover_url} alt="" width={120} height={120} />
      )}
      <form
        onSubmit={add}
        onKeyDown={event => {
          // Enter in a field ends the typing, it doesn't start the download
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
          }
        }}
      >
        <h2>
          {preview.title}{' '}
          <span className="ux-badge numbering">{release?.label ?? KIND_LABEL[preview.kind]}</span>
        </h2>
        <p className="ux-muted">
          {[preview.artist, year, songs(preview.tracks.length)].filter(Boolean).join(' · ')}
        </p>
        {owned.length > 0 && (
          <div className="ux-music-owned">
            In your library already:
            <ul>
              {owned.map(album => (
                <li key={`${album.library} ${album.artist} ${album.title} ${album.year}`}>
                  <strong>{album.title}</strong>{' '}
                  {[album.artist, album.year, album.library].filter(Boolean).join(' · ')}
                </li>
              ))}
            </ul>
            {inLibrary < preview.tracks.length &&
              `${songs(inLibrary)} of ${preview.tracks.length} found there by name.`}
          </div>
        )}
        {preview.library_error && (
          <p className="ux-help">
            TA couldn’t check your music library, only its own record: {preview.library_error}
          </p>
        )}
        {editing ? (
          <MetadataFields original={original} form={form} onChange={setForm} />
        ) : (
          <ol>
            {preview.tracks.map(track => (
              <li key={track.youtube_id} value={track.position}>
                {form.tracks[track.youtube_id]?.title || track.title}{' '}
                <span className="ux-muted">
                  {duration(track.duration_seconds)}
                  {track.downloaded_at && ` · downloaded ${ago(track.downloaded_at)}`}
                  {(track.landed_at || track.in_library) && ' · in your library'}
                </span>
              </li>
            ))}
          </ol>
        )}
        {error && (
          <p className="ux-error-text" role="alert">
            {error}
          </p>
        )}
        {preview.in_progress ? (
          <p>This one is on its way already. It’s in the list of your music.</p>
        ) : (
          <>
            {had > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={again}
                  onChange={event => setAgain(event.target.checked)}
                />{' '}
                Also download the {songs(had)} you have already
              </label>
            )}
            <div className="button-box">
              <button type="submit" disabled={busy || count === 0}>
                {count === 0 ? 'Nothing new to download' : `Download ${songs(count)}`}
              </button>
              <button
                type="button"
                onClick={event => {
                  // a wrong field has to be on the page to be shown
                  if (!editing || event.currentTarget.form?.reportValidity()) setEditing(!editing);
                }}
              >
                {editing ? 'Back to the songs' : 'Edit metadata'}
              </button>
              {isChanged && !editing && <span className="ux-muted">With your changes</span>}
              {form.finished && !editing && (
                <span className="ux-muted">Finished metadata, for {form.finished.library}</span>
              )}
            </div>
          </>
        )}
      </form>
    </article>
  );
};

export default FoundMusic;
