import { FormEvent, useId, useRef, useState } from 'react';
import { addMusic, MusicPreview, previewMusic } from '../../api/ux/client';
import errorText from '../../functions/errorText';
import { ago, duration } from '../../functions/timeText';
import { songs } from './musicText';

const KIND_LABEL = { album: 'Album', playlist: 'Playlist', song: 'Song' };

type AddMusicProps = { onAdded: (message: string) => void };

/** paste a link, see what of it was downloaded before, then download the rest */
const AddMusic = ({ onAdded }: AddMusicProps) => {
  const id = useId();
  const [url, setUrl] = useState('');
  const [found, setFound] = useState<{ url: string; preview: MusicPreview } | null>(null);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState<'reading' | 'adding' | null>(null);
  const [error, setError] = useState('');
  /** counts the questions: only the answer to the last one counts */
  const asked = useRef(0);

  const change = (text: string) => {
    asked.current += 1;
    setUrl(text);
    setFound(null);
    setAgain(false);
    setError('');
    setBusy(null);
  };

  const look = async (event: FormEvent) => {
    event.preventDefault();
    const link = url.trim();
    if (!link) return;
    const question = ++asked.current;
    setBusy('reading');
    setError('');
    try {
      const { data } = await previewMusic(link);
      if (question !== asked.current) return;
      if (data) setFound({ url: link, preview: data });
    } catch (failure) {
      if (question !== asked.current) return;
      setError(errorText(failure));
    }
    setBusy(null);
  };

  const add = async (link: string, title: string) => {
    setBusy('adding');
    setError('');
    try {
      await addMusic(link, again);
      change('');
      onAdded(`Downloading ${title}.`);
    } catch (failure) {
      setError(errorText(failure));
      setBusy(null);
    }
  };

  const preview = found?.preview;
  const had = preview ? preview.tracks.length - preview.new_count : 0;
  const count = preview ? (again ? preview.tracks.length : preview.new_count) : 0;

  return (
    <section className="ux-music-add" aria-label="Add music">
      <form onSubmit={look}>
        <label htmlFor={`${id}-url`}>
          Paste a link to an album, a playlist or a song on YouTube Music.
        </label>
        <div className="ux-inline-form">
          <input
            id={`${id}-url`}
            type="text"
            className="ux-wide-input"
            placeholder="https://music.youtube.com/playlist?list=…"
            value={url}
            onChange={event => change(event.target.value)}
          />
          <button type="submit" disabled={!url.trim() || busy !== null}>
            {busy === 'reading' ? 'Looking…' : 'Look it up'}
          </button>
        </div>
      </form>
      {error && (
        <p className="ux-error-text" role="alert">
          {error}
        </p>
      )}
      {found && preview && (
        <article className="ux-music-found" aria-live="polite">
          {preview.cover_url && <img src={preview.cover_url} alt="" width={120} height={120} />}
          <div>
            <h2>
              {preview.title} <span className="ux-badge numbering">{KIND_LABEL[preview.kind]}</span>
            </h2>
            <p className="ux-muted">
              {[preview.artist, songs(preview.tracks.length)].filter(Boolean).join(' · ')}
            </p>
            <ol>
              {preview.tracks.map(track => (
                <li key={track.youtube_id} value={track.position}>
                  {track.title}{' '}
                  <span className="ux-muted">
                    {duration(track.duration_seconds)}
                    {track.downloaded_at &&
                      ` · downloaded ${ago(track.downloaded_at)}${track.landed_at ? ', in your library' : ''}`}
                  </span>
                </li>
              ))}
            </ol>
            {preview.in_progress ? (
              <p>This one is on its way already. It’s in the list below.</p>
            ) : (
              <>
                {had > 0 && (
                  <label>
                    <input
                      type="checkbox"
                      checked={again}
                      onChange={event => setAgain(event.target.checked)}
                    />{' '}
                    Also download the {songs(had)} you downloaded before
                  </label>
                )}
                <div className="button-box">
                  <button
                    type="button"
                    disabled={busy !== null || count === 0}
                    onClick={() => add(found.url, preview.title)}
                  >
                    {count === 0 ? 'Nothing new to download' : `Download ${songs(count)}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </article>
      )}
    </section>
  );
};

export default AddMusic;
