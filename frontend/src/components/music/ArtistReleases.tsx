import { useCallback, useState } from 'react';
import { getArtist, MusicRelease, previewMusic } from '../../api/ux/client';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';
import LoadingIndicator from '../LoadingIndicator';
import { SearchBox, Tabs } from '../ux/Controls';
import Modal from '../ux/Modal';
import FoundMusic from './FoundMusic';
import { songs, STATE_LABEL } from './musicText';

type Show = 'album' | 'single';

const TYPE_LABEL: Record<MusicRelease['type'], string> = {
  album: 'Album',
  ep: 'EP',
  single: 'Single',
};
/** some artists have hundreds, and each has a picture */
const PAGE = 48;

/** what TA is doing with it counts first, then what the library has */
const badgeOf = ({ state, in_library, library_songs }: MusicRelease) => {
  // the number tells an album from its single, and a whole one from a part
  if (in_library && (!state || state === 'removed'))
    return library_songs ? `${STATE_LABEL.landed}: ${songs(library_songs)}` : STATE_LABEL.landed;
  return state && STATE_LABEL[state];
};

type ReleaseDialogProps = {
  release: MusicRelease;
  onAdded: (title: string) => void;
  onClose: () => void;
};

/** the songs of a release, before it is downloaded */
const ReleaseDialog = ({ release, onAdded, onClose }: ReleaseDialogProps) => {
  const id = release.source_id;
  const {
    data: preview,
    error,
    reload,
  } = useLoad(useCallback(async () => (await previewMusic(id)).data, [id]));
  return (
    <Modal title={release.title} onClose={onClose} wide>
      <LoadError error={error} retry={reload} />
      {!preview && !error && <LoadingIndicator />}
      {preview && (
        <FoundMusic
          url={id}
          preview={preview}
          release={{ label: TYPE_LABEL[release.type], year: release.year }}
          onAdded={onAdded}
        />
      )}
    </Modal>
  );
};

type ArtistReleasesProps = { id: string; onAdded: (title: string) => void; onBack: () => void };

/** everything an artist released, to choose from */
const ArtistReleases = ({ id, onAdded, onBack }: ArtistReleasesProps) => {
  const {
    data: artist,
    error,
    reload,
  } = useLoad(useCallback(async () => (await getArtist(id)).data, [id]));
  const [chosen, setChosen] = useState<Show | null>(null);
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<MusicRelease | null>(null);

  const releases = artist?.releases ?? [];
  const albums = releases.filter(release => release.type === 'album');
  const others = releases.filter(release => release.type !== 'album');
  const show = chosen ?? (albums.length || !others.length ? 'album' : 'single');
  const word = filter.trim().toLowerCase();
  const matching = (show === 'album' ? albums : others).filter(release =>
    `${release.title} ${release.year ?? ''}`.toLowerCase().includes(word),
  );

  return (
    <div className="ux-music-artist">
      {/* the button that was pressed is gone, the keyboard goes on from here */}
      <button type="button" className="ux-link-button" onClick={onBack} autoFocus>
        ← Other artists
      </button>
      <LoadError error={error} retry={reload} />
      {!artist && !error && <LoadingIndicator />}
      {artist && (
        <>
          <h2>{artist.name}</h2>
          <div className="ux-filterbar">
            <Tabs<Show>
              label="Which releases"
              value={show}
              tabs={[
                { value: 'album', label: 'Albums', count: albums.length },
                { value: 'single', label: 'Singles & EPs', count: others.length },
              ]}
              onChange={value => {
                setChosen(value);
                setLimit(PAGE);
              }}
            />
            <SearchBox
              label={`Filter the releases of ${artist.name}`}
              placeholder="Title or year"
              value={filter}
              onChange={value => {
                setFilter(value);
                setLimit(PAGE);
              }}
            />
          </div>
          {artist.library_error && (
            <p className="ux-help">
              TA couldn’t check your music library, only its own record: {artist.library_error}
            </p>
          )}
          {matching.length === 0 && <p>{word ? 'Nothing matches.' : 'There is nothing here.'}</p>}
          <ul className="ux-music-releases">
            {matching.slice(0, limit).map(release => (
              <li key={release.source_id}>
                <button type="button" onClick={() => setPicked(release)}>
                  {release.cover_url ? (
                    <img
                      referrerPolicy="no-referrer"
                      src={release.cover_url}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <span className="ux-music-nocover" />
                  )}
                  <strong>{release.title}</strong>
                  <span className="ux-muted">
                    {[release.type === 'album' ? '' : TYPE_LABEL[release.type], release.year]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {badgeOf(release) && (
                    <span className="ux-badge numbering">{badgeOf(release)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {matching.length > limit && (
            <div className="button-box">
              <button type="button" onClick={() => setLimit(limit + PAGE)}>
                Show more
              </button>
              <span className="ux-muted">
                {limit} of {matching.length}
              </span>
            </div>
          )}
        </>
      )}
      {picked && (
        <ReleaseDialog
          release={picked}
          onClose={() => setPicked(null)}
          onAdded={title => {
            setPicked(null);
            reload();
            onAdded(title);
          }}
        />
      )}
    </div>
  );
};

export default ArtistReleases;
