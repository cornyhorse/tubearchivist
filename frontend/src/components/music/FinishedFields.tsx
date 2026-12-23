import { useCallback, useId, useState } from 'react';
import { getMusicGenres, getMusicLibraries, MusicProblem } from '../../api/ux/client';
import useLoad from '../../functions/useLoad';
import { genresOf, MetadataForm, SEPARATOR } from './metadata';

const loadLibraries = async () => (await getMusicLibraries()).data;

type FinishedFieldsProps = {
  form: MetadataForm;
  onChange: (form: MetadataForm) => void;
  /** what utunes asked for the last time */
  problems?: MusicProblem[];
  folders?: string[];
  /** utunes has the songs: there is no way back to a person's review first */
  isAnswer?: boolean;
};

/** the choice to have an album approved in utunes with the metadata from here */
const FinishedFields = ({
  form,
  onChange,
  problems = [],
  folders = [],
  isAnswer = false,
}: FinishedFieldsProps) => {
  const id = useId();
  const [typed, setTyped] = useState('');
  const { data: setup } = useLoad(loadLibraries);
  const { finished } = form;
  const libraryId = finished?.library_id ?? '';
  const { data: known, error: genreError } = useLoad(
    useCallback(
      async () => (libraryId ? ((await getMusicGenres(libraryId)).data ?? []) : []),
      [libraryId],
    ),
    { key: libraryId },
  );

  // not offered when utunes doesn't let TA do it; a choice made before can be undone
  if (!setup?.available && !finished) {
    return setup?.error ? <p className="ux-help">{setup.error}</p> : null;
  }

  const genres = genresOf(form);
  const change = (changes: Partial<NonNullable<typeof finished>>, genre?: string) =>
    onChange({
      ...form,
      album: genre === undefined ? form.album : { ...form.album, genre },
      finished: {
        library_id: '',
        library: '',
        folder: '',
        no_genre: false,
        placeholders_ok: false,
        ...finished,
        ...changes,
      },
    });
  const add = (name: string) => {
    const genre = name.trim();
    // as the library writes it
    const spelled = known?.find(one => one.toLowerCase() === genre.toLowerCase()) ?? genre;
    if (genre && !genres.includes(spelled)) {
      change({ no_genre: false }, [...genres, spelled].join(SEPARATOR));
    }
    setTyped('');
  };

  const libraries = setup?.libraries ?? [];
  const places = [...new Set([...folders, ...(finished?.folder ? [finished.folder] : [])])];
  return (
    <fieldset className="ux-music-finished">
      {!isAnswer && (
        <label>
          <input
            type="checkbox"
            checked={!!finished}
            onChange={event =>
              event.target.checked ? change({}) : onChange({ ...form, finished: null })
            }
          />{' '}
          Metadata is finished: skip Pending in utunes
        </label>
      )}
      <p className="ux-help">
        {finished
          ? 'utunes approves the album with what you fill in here. You still land it there.'
          : 'Off: you check and approve the album in utunes.'}
      </p>
      {setup?.error && <p className="ux-failed">{setup.error}</p>}
      {setup && !setup.available && !setup.error && (
        <p className="ux-failed">
          TA’s token isn’t allowed to approve metadata any more. The album will wait in utunes.
        </p>
      )}
      {finished && (
        <div className="ux-music-fields">
          <label htmlFor={`${id}-library`}>
            Library
            <select
              id={`${id}-library`}
              required
              value={libraryId}
              onChange={event =>
                change({
                  library_id: event.target.value,
                  library: event.target.selectedOptions[0].text,
                  folder: '',
                })
              }
            >
              <option value="" disabled>
                Choose…
              </option>
              {libraryId && !libraries.some(library => library.id === libraryId) && (
                <option value={libraryId}>{finished.library || libraryId}</option>
              )}
              {libraries.map(library => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
            </select>
          </label>
          {places.length > 0 && (
            <label htmlFor={`${id}-folder`}>
              Folder
              <select
                id={`${id}-folder`}
                required={folders.length > 0}
                value={finished.folder}
                onChange={event => change({ folder: event.target.value })}
              >
                <option value="">Choose…</option>
                {places.map(place => (
                  <option key={place}>{place}</option>
                ))}
              </select>
            </label>
          )}
          <div>
            <label htmlFor={`${id}-genre`}>
              Genre
              <select
                id={`${id}-genre`}
                value=""
                disabled={!libraryId}
                aria-invalid={problems.some(problem => problem.field === 'genre') || undefined}
                onChange={event => add(event.target.value)}
              >
                <option value="">{libraryId ? 'Add a genre…' : 'Choose a library first'}</option>
                {known
                  ?.filter(name => !genres.includes(name))
                  .map(name => (
                    <option key={name}>{name}</option>
                  ))}
              </select>
            </label>
            {genreError && <p className="ux-failed">{genreError.message}</p>}
          </div>
          <label htmlFor={`${id}-new`}>
            A new genre
            <span className="ux-music-new">
              <input
                id={`${id}-new`}
                type="text"
                maxLength={100}
                value={typed}
                onChange={event => setTyped(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    add(typed);
                  }
                }}
                // what is typed counts, also without the button
                onBlur={() => add(typed)}
              />
              <button type="button" onClick={() => add(typed)}>
                Add
              </button>
            </span>
          </label>
        </div>
      )}
      {finished && (
        <>
          {genres.length > 0 && (
            <ul className="ux-music-genres" aria-label="Genres">
              {genres.map(genre => (
                <li key={genre}>
                  {genre}{' '}
                  <button
                    type="button"
                    className="ux-link-button"
                    aria-label={`Remove ${genre}`}
                    onClick={() => change({}, genres.filter(one => one !== genre).join(SEPARATOR))}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label>
            <input
              type="checkbox"
              checked={finished.no_genre}
              onChange={event =>
                event.target.checked ? change({ no_genre: true }, '') : change({ no_genre: false })
              }
            />{' '}
            No genre, on purpose
          </label>
          {(finished.placeholders_ok ||
            problems.some(problem => problem.reason === 'placeholder')) && (
            <label>
              <input
                type="checkbox"
                checked={finished.placeholders_ok}
                onChange={event => change({ placeholders_ok: event.target.checked })}
              />{' '}
              Names like “Audio Track” are right
            </label>
          )}
        </>
      )}
    </fieldset>
  );
};

export default FinishedFields;
