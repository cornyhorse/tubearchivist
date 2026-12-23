import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import iconRescan from '/img/icon-rescan.svg';
import {
  checkMusic,
  getMusicSetup,
  listMusic,
  MusicAction,
  MusicAlbum,
  musicAction,
} from '../api/ux/client';
import AddMusic from '../components/music/AddMusic';
import AlbumDialog from '../components/music/AlbumDialog';
import { approvalText, isMoving, songs, STATE_LABEL, titleOf } from '../components/music/musicText';
import LoadError from '../components/LoadError';
import LoadingIndicator from '../components/LoadingIndicator';
import ScrollToTopOnNavigate from '../components/ScrollToTop';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import { SearchBox, Tabs, ToolbarButton } from '../components/ux/Controls';
import DataTable, { Column } from '../components/ux/DataTable';
import Routes from '../configuration/routes/RouteList';
import attempt from '../functions/attempt';
import { ago } from '../functions/timeText';
import useLoad from '../functions/useLoad';
import usePolling from '../functions/usePolling';

type Tab = 'open' | 'all';

const loadSetup = async () => (await getMusicSetup()).data;

const State = ({ album }: { album: MusicAlbum }) => {
  const progress = album.job?.progress;
  const problem = ['stopped', 'incomplete', 'returned'].includes(album.state);
  return (
    <>
      {album.state === 'review' && album.utunes_url ? (
        <a href={album.utunes_url} target="_blank" rel="noreferrer">
          {STATE_LABEL.review}
        </a>
      ) : (
        <span className={problem ? 'ux-failed' : undefined}>
          {album.state === 'landed' && album.landed_count < album.track_count
            ? `${album.landed_count} of ${songs(album.track_count)} in your library`
            : STATE_LABEL[album.state]}
          {album.state === 'landed' && album.landed_at && `, ${ago(album.landed_at)}`}
        </span>
      )}
      {(progress?.message || album.message) && (
        <>
          <br />
          <span className="ux-muted">{progress?.message || album.message}</span>
        </>
      )}
      {approvalText(album) && (
        <>
          <br />
          <span className={album.can_answer ? 'ux-failed' : 'ux-muted'}>{approvalText(album)}</span>
        </>
      )}
    </>
  );
};

/** YouTube Music to the music library, and the record of what was downloaded */
const Music = () => {
  const { data: setup, error: setupError, reload: reloadSetup } = useLoad(loadSetup);
  const [tab, setTab] = useState<Tab>('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(false);
  const [shown, setShown] = useState<MusicAlbum | null>(null);
  const [removing, setRemoving] = useState<MusicAlbum | null>(null);

  // a search is a question about everything that was ever downloaded
  const openOnly = tab === 'open' && !search;
  const {
    data: list,
    error,
    reload,
    poll,
  } = useLoad(
    useCallback(
      async () => (await listMusic({ q: search, open: openOnly, page })).data,
      [search, openOnly, page],
    ),
    { key: `${openOnly}` },
  );
  const albums = list?.data;
  usePolling(poll, albums?.some(isMoving) ? 5000 : 60000);

  const total = list?.paginate.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (list?.paginate.page_size ?? 1)));
  // the last rows of the last page are gone: show the page before it
  if (list && page > pages) setPage(pages);

  const act = async (album: MusicAlbum, action: MusicAction) => {
    await musicAction(album.id, action);
    reload();
  };

  const columns: Column<MusicAlbum>[] = [
    {
      key: 'cover',
      header: '',
      className: 'ux-col-cover',
      render: album =>
        album.cover_url && (
          <img referrerPolicy="no-referrer" src={album.cover_url} alt="" loading="lazy" />
        ),
    },
    {
      key: 'title',
      header: 'Music',
      className: 'ux-col-title',
      render: album => (
        <>
          <button
            type="button"
            className="ux-link-button ux-music-title"
            onClick={() => setShown(album)}
          >
            {titleOf(album)}
          </button>
          <br />
          <span className="ux-muted">
            {[album.edits.album_artist || album.artist, album.edits.year || album.year]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </>
      ),
    },
    {
      key: 'songs',
      header: 'Songs',
      help: 'How many were downloaded, of all in the record',
      render: album =>
        album.downloaded_count === album.track_count
          ? songs(album.track_count)
          : `${album.downloaded_count} of ${songs(album.track_count)}`,
    },
    { key: 'state', header: 'Where it is', render: album => <State album={album} /> },
    { key: 'added', header: 'Added', render: album => ago(album.created_at) },
    {
      key: 'actions',
      header: 'Actions',
      className: 'ux-col-actions',
      render: album => (
        <div className="ux-row-actions">
          {album.can_answer && (
            <button
              type="button"
              className="ux-row-button"
              title="Fill in what utunes asked for"
              aria-label={`Fill in: ${titleOf(album)}`}
              onClick={() => setShown(album)}
            >
              Fill in…
            </button>
          )}
          {album.actions.includes('retry') && (
            <button
              type="button"
              className="ux-row-button"
              title="Download the songs that are missing"
              aria-label={`Try again: ${titleOf(album)}`}
              onClick={() => attempt(() => act(album, 'retry'))}
            >
              Try again
            </button>
          )}
          {album.actions.includes('send') && (
            <button
              type="button"
              className="ux-row-button"
              title="Hand the downloaded songs over to utunes"
              aria-label={`Send to utunes: ${titleOf(album)}`}
              onClick={() => attempt(() => act(album, 'send'))}
            >
              Send to utunes
            </button>
          )}
          {album.actions.includes('remove') && (
            <button
              type="button"
              className="ux-row-button"
              title="Delete TA’s copies; the record stays"
              aria-label={`Don’t keep: ${titleOf(album)}`}
              onClick={() => setRemoving(album)}
            >
              Don’t keep…
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <title>TA | Music</title>
      <ScrollToTopOnNavigate />
      <div className="boxed-content">
        <div className="title-split">
          <div className="title-bar">
            <h1>Music</h1>
            <p className="ux-help">
              Songs from YouTube Music go to utunes, where you review them and choose the library.
              TA then deletes its copies and keeps a record of what you downloaded.
            </p>
          </div>
          {setup?.ready && (
            <div className="ux-toolbar">
              <ToolbarButton
                label="Check utunes now"
                help="TA asks utunes every two minutes; this asks right away."
                icon={iconRescan}
                busy={checking}
                onClick={async () => {
                  setChecking(true);
                  await attempt(checkMusic);
                  setChecking(false);
                  reload();
                }}
              />
            </div>
          )}
        </div>

        <LoadError error={setupError} retry={reloadSetup} />
        {setup && !setup.ready && (
          <p role="status">
            Adding music isn’t set up yet.{' '}
            <Link to={`${Routes.SettingsMediaServer}#music`}>See what’s missing</Link>
          </p>
        )}
        {setup?.ready && (
          <AddMusic
            onAdded={text => {
              setMessage(text);
              setSearch('');
              setTab('open');
              setPage(1);
              reload();
            }}
          />
        )}
        <p role="status">{message}</p>

        <div className="ux-filterbar">
          <Tabs<Tab>
            label="Which music"
            value={search ? 'all' : tab}
            tabs={[
              { value: 'open', label: 'Not finished' },
              { value: 'all', label: 'Everything' },
            ]}
            onChange={value => {
              setTab(value);
              setSearch('');
              setPage(1);
            }}
          />
          <SearchBox
            label="Search downloaded music"
            placeholder="Did I download…"
            value={search}
            onChange={value => {
              setSearch(value);
              setPage(1);
            }}
          />
        </div>

        <LoadError error={error} retry={reload} />
        {!albums && !error && <LoadingIndicator />}
        {albums && (
          <DataTable
            caption="Music from YouTube Music"
            rows={albums}
            columns={columns}
            rowKey={album => String(album.id)}
            empty={
              search
                ? `Nothing you downloaded matches “${search}”.`
                : openOnly
                  ? 'Nothing is on its way. Everything holds what you downloaded before.'
                  : 'No music downloaded yet.'
            }
          />
        )}
        {pages > 1 && (
          <div className="button-box">
            <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Newer
            </button>
            <span className="ux-muted">
              Page {page} of {pages}
            </span>
            <button type="button" disabled={page === pages} onClick={() => setPage(page + 1)}>
              Older
            </button>
          </div>
        )}
      </div>

      {shown && (
        <AlbumDialog
          id={shown.id}
          title={titleOf(shown)}
          onClose={() => setShown(null)}
          onChanged={reload}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Don’t keep ${titleOf(removing)}?`}
          onClose={() => setRemoving(null)}
          choices={[
            {
              label: 'Delete TA’s copies',
              danger: true,
              run: () => act(removing, 'remove'),
            },
          ]}
        >
          <p>
            The songs TA holds are deleted. The record that you downloaded them stays, and nothing
            in your music library changes.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default Music;
