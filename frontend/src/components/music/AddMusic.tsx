import { FormEvent, useId, useRef, useState } from 'react';
import { findArtists, MusicArtist, MusicPreview, previewMusic } from '../../api/ux/client';
import errorText from '../../functions/errorText';
import ArtistReleases from './ArtistReleases';
import FoundMusic from './FoundMusic';

type AddMusicProps = { onAdded: (message: string) => void };
type Found =
  | { kind: 'link'; url: string; preview: MusicPreview }
  | { kind: 'artists'; artists: MusicArtist[] };

const LINK = /^(https?:\/\/|(www\.|m\.|music\.)?youtube\.com\/|youtu\.be\/)/i;
/** ids of albums and playlists; that of a song could be a name */
const ID = /^(OLAK5uy_|RDCLAK5uy_|MPREb_|PL)[\w-]{10,}$/;

/** the link in what was typed, null when it is a name */
const linkOf = (text: string) => {
  if (ID.test(text)) return text;
  if (!LINK.test(text)) return null;
  return /^https?:/i.test(text) ? text : `https://${text}`;
};

/** find an artist or paste a link, and choose what to download */
const AddMusic = ({ onAdded }: AddMusicProps) => {
  const id = useId();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [artist, setArtist] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** counts the questions: only the answer to the last one counts */
  const asked = useRef(0);

  const change = (value: string) => {
    asked.current += 1;
    setText(value);
    setFound(null);
    setArtist(null);
    setError('');
    setBusy(false);
  };

  const ask = async (question: string): Promise<Found> => {
    const url = linkOf(question);
    if (!url) return { kind: 'artists', artists: (await findArtists(question)).data ?? [] };
    return { kind: 'link', url, preview: (await previewMusic(url)).data as MusicPreview };
  };

  const look = async (event: FormEvent) => {
    event.preventDefault();
    const question = ++asked.current;
    setBusy(true);
    setFound(null);
    setArtist(null);
    setError('');
    try {
      const answer = await ask(text.trim());
      if (question !== asked.current) return;
      setFound(answer);
    } catch (failure) {
      if (question !== asked.current) return;
      setError(errorText(failure));
    }
    setBusy(false);
  };

  return (
    <section className="ux-music-add" aria-label="Add music">
      <form onSubmit={look}>
        <label htmlFor={`${id}-text`}>
          Search for an artist, or paste a link to an album, a playlist or a song on YouTube Music.
        </label>
        <div className="ux-inline-form">
          <input
            id={`${id}-text`}
            type="text"
            className="ux-wide-input"
            placeholder="Artist or link"
            maxLength={200}
            value={text}
            onChange={event => change(event.target.value)}
          />
          <button type="submit" disabled={!text.trim() || busy}>
            {busy ? 'Looking…' : 'Search'}
          </button>
        </div>
      </form>
      {error && (
        <p className="ux-error-text" role="alert">
          {error}
        </p>
      )}
      {found?.kind === 'link' && (
        <FoundMusic
          url={found.url}
          preview={found.preview}
          onAdded={title => {
            change('');
            onAdded(`Downloading ${title}.`);
          }}
        />
      )}
      {found?.kind === 'artists' && !artist && (
        <>
          {found.artists.length === 0 && <p>YouTube Music has no artist with that name.</p>}
          <ul className="ux-music-artists" aria-label="Artists">
            {found.artists.map(({ id: key, name, image_url }) => (
              <li key={key}>
                <button type="button" onClick={() => setArtist(key)}>
                  {image_url && <img referrerPolicy="no-referrer" src={image_url} alt="" />}
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {artist && (
        // stays open: there may be more to choose
        <ArtistReleases
          id={artist}
          onBack={() => setArtist(null)}
          onAdded={title => onAdded(`Downloading ${title}.`)}
        />
      )}
    </section>
  );
};

export default AddMusic;
