import { useId } from 'react';
import { AlbumFields, MetadataForm, Original, TrackFields } from './metadata';

type MetadataFieldsProps = {
  original: Original;
  form: MetadataForm;
  onChange: (form: MetadataForm) => void;
};

/** what goes into the files, for utunes and the music library */
const MetadataFields = ({ original, form, onChange }: MetadataFieldsProps) => {
  const id = useId();
  const { kind } = original;

  const albumField = (key: keyof AlbumFields, label: string, placeholder?: string) => (
    <label htmlFor={`${id}-${key}`}>
      {label}
      <input
        id={`${id}-${key}`}
        type={key === 'year' ? 'number' : 'text'}
        min={key === 'year' ? 1000 : undefined}
        max={key === 'year' ? 2999 : undefined}
        maxLength={key === 'genre' ? 100 : 300}
        placeholder={placeholder}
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
      type={key === 'track' ? 'number' : 'text'}
      min={key === 'track' ? 1 : undefined}
      max={key === 'track' ? 999 : undefined}
      maxLength={key === 'artists' ? undefined : 300}
      placeholder={name}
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
      <div className="ux-music-fields">
        {albumField('album', 'Album', kind === 'playlist' ? 'Each song’s own album' : unknown)}
        {albumField('album_artist', 'Album artist', unknown)}
        {albumField('year', 'Year', undefined)}
        {albumField('genre', 'Genre', 'None')}
      </div>
      {kind === 'playlist' && (
        <p className="ux-help">
          Fill in an album to file the whole playlist as one album, with its songs numbered in this
          order.
        </p>
      )}
      <div className="ux-table-scroll">
        <table className="ux-music-tracks">
          <thead>
            <tr>
              <th scope="col">Track</th>
              <th scope="col">Title</th>
              <th scope="col">Artists</th>
              {kind === 'playlist' && <th scope="col">Album</th>}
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
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ux-help">
        Separate several artists with a semicolon. A field you empty is filled in as YouTube has it.
      </p>
    </div>
  );
};

export default MetadataFields;
