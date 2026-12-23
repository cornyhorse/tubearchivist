import { useId, useState } from 'react';
import { MusicProblem } from '../../api/ux/client';
import FinishedFields from './FinishedFields';
import { AlbumFields, MetadataForm, missingOf, Original, TrackFields } from './metadata';

type MetadataFieldsProps = {
  original: Original;
  form: MetadataForm;
  onChange: (form: MetadataForm) => void;
  /** what utunes asked for, when it has the songs */
  answer?: { problems: MusicProblem[]; folders: string[]; library_id?: string };
};

/** the fields as utunes calls them */
const IN_UTUNES: Partial<Record<keyof TrackFields, string>> = { artists: 'artist' };

/** what goes into the files, for utunes and the music library */
const MetadataFields = ({ original, form, onChange, answer }: MetadataFieldsProps) => {
  const id = useId();
  const { kind } = original;
  const [hasDiscs, setHasDiscs] = useState(
    () =>
      Object.values(form.tracks).some(track => track.disc) ||
      !!answer?.problems.some(problem => problem.field === 'disc'),
  );
  const isAsked = (field: string, youtubeId?: string) =>
    answer?.problems.some(
      problem => problem.field === field && (!youtubeId || problem.youtube_id === youtubeId),
    ) || undefined;
  const missing = form.finished ? missingOf(form, original) : [];

  const albumField = (key: keyof AlbumFields, label: string, placeholder?: string) => (
    <label htmlFor={`${id}-${key}`}>
      {label}
      <input
        id={`${id}-${key}`}
        type={key === 'year' ? 'number' : 'text'}
        min={key === 'year' ? 1000 : undefined}
        max={key === 'year' ? 2999 : undefined}
        maxLength={key === 'genre' ? 1000 : 300}
        placeholder={placeholder}
        aria-invalid={isAsked(key)}
        value={form.album[key] ?? original.album[key]}
        onChange={event =>
          onChange({ ...form, album: { ...form.album, [key]: event.target.value } })
        }
      />
    </label>
  );

  // on a phone the placeholder says what a field is, there is no table head
  const trackField = (
    youtubeId: string,
    position: number,
    key: keyof TrackFields,
    name: string,
  ) => (
    <input
      type={key === 'track' || key === 'disc' ? 'number' : 'text'}
      min={key === 'track' || key === 'disc' ? 1 : undefined}
      max={key === 'track' ? 999 : key === 'disc' ? 99 : undefined}
      maxLength={key === 'artists' ? undefined : 300}
      placeholder={name}
      aria-invalid={isAsked(IN_UTUNES[key] ?? key, youtubeId)}
      aria-label={original.songs.length > 1 ? `${name} of song ${position}` : name}
      value={form.tracks[youtubeId]?.[key] ?? original.tracks[youtubeId][key]}
      onChange={event =>
        onChange({
          ...form,
          tracks: {
            ...form.tracks,
            [youtubeId]: { ...form.tracks[youtubeId], [key]: event.target.value },
          },
        })
      }
    />
  );

  const unknown = kind === 'album' ? undefined : 'As YouTube has it';
  return (
    <div className="ux-music-metadata">
      <FinishedFields
        form={form}
        onChange={onChange}
        problems={answer?.problems}
        folders={form.finished?.library_id === answer?.library_id ? answer?.folders : undefined}
        isAnswer={!!answer}
      />
      <div className="ux-music-fields">
        {albumField('album', 'Album', kind === 'playlist' ? 'Each song’s own album' : unknown)}
        {albumField('album_artist', 'Album artist', unknown)}
        {albumField('year', 'Year', undefined)}
        {!form.finished && albumField('genre', 'Genre', 'None')}
      </div>
      {kind === 'playlist' && (
        <p className="ux-help">
          Fill in an album to file the whole playlist as one album, with its songs numbered in this
          order.
        </p>
      )}
      {(form.finished || hasDiscs) && original.songs.length > 1 && (
        <label>
          <input
            type="checkbox"
            checked={hasDiscs}
            onChange={event => {
              setHasDiscs(event.target.checked);
              if (event.target.checked) return;
              const tracks = Object.entries(form.tracks).map(([key, track]) => [
                key,
                { ...track, disc: undefined },
              ]);
              onChange({ ...form, tracks: Object.fromEntries(tracks) });
            }}
          />{' '}
          More than one disc
        </label>
      )}
      <div className="ux-table-scroll">
        <table className="ux-music-tracks">
          <thead>
            <tr>
              <th scope="col">Track</th>
              <th scope="col">Title</th>
              <th scope="col">Artists</th>
              {kind === 'playlist' && <th scope="col">Album</th>}
              {hasDiscs && <th scope="col">Disc</th>}
            </tr>
          </thead>
          <tbody>
            {original.songs.map(({ youtube_id, position }) => (
              <tr key={youtube_id}>
                <td>{trackField(youtube_id, position, 'track', 'Track number')}</td>
                <td>{trackField(youtube_id, position, 'title', 'Title')}</td>
                <td>{trackField(youtube_id, position, 'artists', 'Artists')}</td>
                {kind === 'playlist' && (
                  <td>{trackField(youtube_id, position, 'album', 'Album')}</td>
                )}
                {hasDiscs && <td>{trackField(youtube_id, position, 'disc', 'Disc')}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing.length > 0 && (
        <p role="status" className="ux-music-missing">
          Still empty: {missing.join(', ')}. Without it the album waits on the Pending page in
          utunes.
        </p>
      )}
      <p className="ux-help">
        Separate several artists with a semicolon. A field you empty is filled in as YouTube has it.
      </p>
    </div>
  );
};

export default MetadataFields;
