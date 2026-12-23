import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MusicSettings from '../components/settings/MusicSettings';
import { useNoticeStore } from '../stores/NoticeStore';
import Music from './Music';

type Answer = [number, unknown];
let answers: Record<string, Answer | (() => Answer | Promise<Answer>)>;
let sent: { call: string; body: unknown }[];

const URL_TEXT = 'https://music.youtube.com/playlist?list=OLAK5uy_1';
const SETUP = {
  ready: true,
  missing: [],
  folder: '/music',
  folder_ok: true,
  utunes_path: '/incoming',
  web_url: 'https://utunes.example',
};
const album = (changes = {}) => ({
  id: 1,
  source_id: 'OLAK5uy_1',
  kind: 'album',
  title: 'Kind Of Blue',
  artist: 'Miles Davis',
  year: 1959,
  cover_url: 'https://i.ytimg.com/x',
  state: 'review',
  message: '',
  edits: {},
  editable: false,
  actions: [],
  track_count: 2,
  downloaded_count: 2,
  landed_count: 0,
  finished: null,
  approval: '',
  approval_note: '',
  can_answer: false,
  problems: [],
  folders: [],
  utunes_url: 'https://utunes.example/ingest/4/',
  job: null,
  created_at: new Date().toISOString(),
  landed_at: null,
  ...changes,
});
const track = (position: number, changes = {}) => ({
  youtube_id: `song${position}`,
  position,
  title: `Song ${position}`,
  artist: 'Miles Davis',
  duration_seconds: 65,
  downloaded_at: null,
  landed_at: null,
  in_library: false,
  tags: {},
  edits: {},
  ...changes,
});
const preview = (changes = {}) => ({
  source_id: 'OLAK5uy_1',
  kind: 'album',
  title: 'Kind Of Blue',
  artist: 'Miles Davis',
  cover_url: '',
  tracks: [track(1, { downloaded_at: '2026-01-02T00:00:00Z' }), track(2)],
  year: null,
  edits: { album: {}, tracks: [] },
  library_albums: [],
  library_error: '',
  new_count: 1,
  album_id: null,
  in_progress: false,
  ...changes,
});
const list = (rows: unknown[], total = rows.length): Answer => [
  200,
  { data: rows, paginate: { page: 1, page_size: 50, total } },
];

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  sent = [];
  answers = {
    'GET /api/music/setup/': [200, SETUP],
    'GET /api/music/': list([album()]),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      const call = `${init?.method ?? 'GET'} ${path}`;
      sent.push({ call, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const found = answers[call] ?? answers[call.split('?')[0]] ?? [500, { error: 'boom' }];
      const [status, body] = typeof found === 'function' ? await found() : found;
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    }),
  );
  window.scrollTo = vi.fn() as never;
  useNoticeStore.getState().setNotice('');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = (page = <Music />) => render(<MemoryRouter>{page}</MemoryRouter>);
const lookUp = async () => {
  fireEvent.change(await screen.findByRole('textbox', { name: /paste a link/ }), {
    target: { value: ` ${URL_TEXT} ` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
};
const posts = () => sent.filter(item => item.call.startsWith('POST'));

describe('adding music', () => {
  it('shows what was downloaded before, and downloads only the rest unless asked', async () => {
    answers['POST /api/music/preview/'] = [200, preview()];
    answers['POST /api/music/'] = [201, album({ state: 'downloading' })];
    open();
    await lookUp();
    expect(await screen.findByRole('button', { name: 'Download 1 song' })).toBeTruthy();
    expect(screen.getByText(/downloaded 1\/2\/2026|downloaded .*2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /1 song you have already/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Download 2 songs' }));
    expect(await screen.findByText('Downloading Kind Of Blue.')).toBeTruthy();
    expect(posts()).toEqual([
      { call: 'POST /api/music/preview/', body: { url: URL_TEXT } },
      {
        call: 'POST /api/music/',
        body: {
          url: URL_TEXT,
          songs: ['song1', 'song2'],
          edits: { album: {}, tracks: [] },
          finished: null,
        },
      },
    ]);
    // ready for the next one
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('offers nothing when there is nothing new, or when it is on its way', async () => {
    answers['POST /api/music/preview/'] = [200, preview({ new_count: 0 })];
    open();
    await lookUp();
    const button = await screen.findByRole('button', { name: 'Nothing new to download' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    answers['POST /api/music/preview/'] = [200, preview({ in_progress: true })];
    await lookUp();
    expect(await screen.findByText(/on its way already/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Download/ })).toBeNull();
  });

  it('says why a link can’t be read or added', async () => {
    answers['POST /api/music/preview/'] = [400, { error: 'not a link to YouTube Music' }];
    open();
    await lookUp();
    expect((await screen.findByRole('alert')).textContent).toContain('not a link');
    answers['POST /api/music/preview/'] = [200, preview()];
    answers['POST /api/music/'] = [400, { error: 'on its way already' }];
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Download 1 song' }));
    expect((await screen.findByRole('alert')).textContent).toContain('on its way');
  });

  it('ignores the answer for a link that was changed meanwhile', async () => {
    let answer: (value: Answer) => void = () => {};
    answers['POST /api/music/preview/'] = () =>
      new Promise<Answer>(resolve => {
        answer = resolve;
      });
    open();
    await lookUp();
    await waitFor(() => expect(posts()).toHaveLength(1));
    fireEvent.change(screen.getByRole('textbox', { name: /paste a link/ }), {
      target: { value: 'https://music.youtube.com/watch?v=other' },
    });
    answer([200, preview()]);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole('article')).toBeNull();
    const button = screen.getByRole('button', { name: 'Search' });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('points to the settings when it isn’t set up; the record is still there', async () => {
    answers['GET /api/music/setup/'] = [200, { ...SETUP, ready: false }];
    open();
    const link = await screen.findByRole('link', { name: 'See what’s missing' });
    expect(link.getAttribute('href')).toBe('/settings/media-server/#music');
    expect(screen.queryByRole('textbox', { name: /paste a link/ })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Kind Of Blue' })).toBeTruthy();
  });
});

const ARTISTS = 'GET /api/music/artists/';
const release = (number: number, changes = {}) => ({
  source_id: `OLAK5uy_${number}`,
  title: `Record ${number}`,
  type: 'album',
  year: 1950 + number,
  cover_url: '',
  album_id: null,
  state: null,
  in_library: false,
  library_songs: 0,
  ...changes,
});
const search = async (text: string) => {
  fireEvent.change(await screen.findByRole('textbox', { name: /Search for an artist/ }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('searching for an artist', () => {
  beforeEach(() => {
    answers[ARTISTS] = [200, [{ id: 'UC1', name: 'Miles Davis', image_url: 'https://yt3/m' }]];
    answers['GET /api/music/artists/UC1/'] = [
      200,
      {
        id: 'UC1',
        name: 'Miles Davis',
        image_url: '',
        library_error: '',
        releases: [
          ...Array.from({ length: 50 }, (_, index) => release(index + 1)),
          release(60, { type: 'ep', title: 'Short', state: 'landed', cover_url: 'https://yt3/s' }),
          release(61, { type: 'single', title: 'One song', year: null }),
        ],
      },
    ];
  });

  it('lists the releases, and downloads the one that is chosen', async () => {
    answers['POST /api/music/preview/'] = [200, preview({ title: 'Record 9' })];
    answers['POST /api/music/'] = [201, album()];
    open();
    await search('miles');
    fireEvent.click(await screen.findByRole('button', { name: 'Miles Davis' }));
    expect(await screen.findByText('Record 48')).toBeTruthy();
    expect(screen.queryByText('Record 49')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('Record 49')).toBeTruthy();
    fireEvent.click(screen.getByText('Record 9'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Download 1 song' }));
    expect(await screen.findByText('Downloading Record 9.')).toBeTruthy();
    expect(posts().map(item => (item.body as { url: string }).url)).toEqual([
      'OLAK5uy_9',
      'OLAK5uy_9',
    ]);
    // the year that the list showed is written
    expect((posts()[1].body as { edits: object }).edits).toEqual({
      album: { year: 1959 },
      tracks: [],
    });
    // there may be more to choose
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Miles Davis' })).toBeTruthy();
  });

  it('shows singles and EPs apart, and filters by title and year', async () => {
    open();
    await search('miles');
    fireEvent.click(await screen.findByRole('button', { name: 'Miles Davis' }));
    fireEvent.click(await screen.findByRole('tab', { name: /Singles/ }));
    expect(screen.getByRole('button', { name: /Short.*EP · 2010.*In your library/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /One song.*Single/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Albums/ }));
    const filter = screen.getByRole('searchbox', { name: /Filter the releases/ });
    fireEvent.change(filter, { target: { value: '1977' } });
    await waitFor(() => expect(screen.queryByText('Record 1')).toBeNull());
    expect(screen.getByText('Record 27')).toBeTruthy();
    fireEvent.change(filter, { target: { value: 'zzz' } });
    expect(await screen.findByText('Nothing matches.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Other artists/ }));
    expect(await screen.findByRole('button', { name: 'Miles Davis' })).toBeTruthy();
  });

  it('begins with the singles when there are no albums, and closes a release', async () => {
    answers['GET /api/music/artists/UC1/'] = [
      200,
      { id: 'UC1', name: 'New', image_url: '', releases: [release(1, { type: 'single' })] },
    ];
    open();
    await search('new');
    fireEvent.click(await screen.findByRole('button', { name: 'Miles Davis' }));
    fireEvent.click(await screen.findByText('Record 1'));
    const dialog = await screen.findByRole('dialog');
    expect((await within(dialog).findByRole('alert')).textContent).toContain('boom');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when nobody has that name, or nothing was released', async () => {
    answers[ARTISTS] = [200, []];
    open();
    await search('qqqq');
    expect(await screen.findByText('YouTube Music has no artist with that name.')).toBeTruthy();
    answers[ARTISTS] = [200, [{ id: 'UC1', name: 'Quiet', image_url: '' }]];
    answers['GET /api/music/artists/UC1/'] = [
      200,
      { id: 'UC1', name: 'Quiet', image_url: '', releases: [] },
    ];
    await search('quiet');
    fireEvent.click(await screen.findByRole('button', { name: 'Quiet' }));
    expect(await screen.findByText('There is nothing here.')).toBeTruthy();
  });

  it('knows a link or an id from a name', async () => {
    answers['POST /api/music/preview/'] = [200, preview()];
    open();
    for (const text of [
      'music.youtube.com/watch?v=x',
      'OLAK5uy_1234567890',
      'https://youtu.be/x',
    ]) {
      await search(text);
      await screen.findByRole('article');
    }
    expect(posts().map(item => (item.body as { url: string }).url)).toEqual([
      'https://music.youtube.com/watch?v=x',
      'OLAK5uy_1234567890',
      'https://youtu.be/x',
    ]);
    expect(sent.some(item => item.call.startsWith(ARTISTS))).toBe(false);
  });
});

describe('what the library has already', () => {
  it('names the album and leaves its songs out', async () => {
    answers['POST /api/music/preview/'] = [
      200,
      preview({
        tracks: [track(1, { in_library: true }), track(2)],
        library_albums: [
          { title: 'Kind of Blue', artist: 'Miles Davis', year: 2009, library: 'Jazz' },
        ],
      }),
    ];
    answers['POST /api/music/'] = [201, album()];
    open();
    await lookUp();
    expect(await screen.findByText(/In your library already/)).toBeTruthy();
    expect(screen.getByText(/Miles Davis · 2009 · Jazz/)).toBeTruthy();
    expect(screen.getByText(/1 song of 2 found there by name/)).toBeTruthy();
    expect(screen.getAllByText(/· in your library/)).toHaveLength(1);
    fireEvent.click(screen.getByRole('checkbox', { name: /1 song you have already/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Download 2 songs' }));
    await screen.findByText('Downloading Kind Of Blue.');
    expect((posts()[1].body as { songs: string[] }).songs).toEqual(['song1', 'song2']);
  });

  it('marks releases, unless TA is working on them', async () => {
    answers[ARTISTS] = [200, [{ id: 'UC1', name: 'Miles Davis', image_url: '' }]];
    answers['GET /api/music/artists/UC1/'] = [
      200,
      {
        id: 'UC1',
        name: 'Miles Davis',
        image_url: '',
        library_error: '',
        releases: [
          release(1, { in_library: true, library_songs: 9 }),
          release(2, { in_library: true, state: 'removed' }),
          release(3, { in_library: true, state: 'review' }),
          release(4, { state: 'removed' }),
          release(5),
        ],
      },
    ];
    open();
    await search('miles');
    fireEvent.click(await screen.findByRole('button', { name: 'Miles Davis' }));
    await screen.findByText('Record 1');
    const badges = [...document.querySelectorAll('.ux-music-releases .ux-badge')];
    expect(badges.map(badge => badge.textContent)).toEqual([
      'In your library: 9 songs',
      'In your library',
      'Waiting for you in utunes',
      'Not kept',
    ]);
  });

  it('says when it could not be checked', async () => {
    answers['POST /api/music/preview/'] = [200, preview({ library_error: 'can’t reach utunes' })];
    answers[ARTISTS] = [200, [{ id: 'UC1', name: 'Miles Davis', image_url: '' }]];
    answers['GET /api/music/artists/UC1/'] = [
      200,
      { id: 'UC1', name: 'M', image_url: '', library_error: 'can’t reach utunes', releases: [] },
    ];
    open();
    await lookUp();
    expect(await screen.findByText(/check your music library.*can’t reach utunes/)).toBeTruthy();
    await search('miles');
    fireEvent.click(await screen.findByRole('button', { name: 'Miles Davis' }));
    expect(await screen.findByText(/check your music library.*can’t reach utunes/)).toBeTruthy();
  });
});

describe('metadata', () => {
  it('sends only what was changed', async () => {
    answers['POST /api/music/preview/'] = [
      200,
      preview({
        edits: {
          album: { genre: 'Jazz' },
          tracks: [{ youtube_id: 'song2', artists: ['A', 'B'], genre: 'Blues' }],
        },
      }),
    ];
    answers['POST /api/music/'] = [201, album()];
    open();
    await lookUp();
    expect(await screen.findByText('With your changes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit metadata' }));
    expect((screen.getByLabelText('Artists of song 2') as HTMLInputElement).value).toBe('A; B');
    expect((screen.getByLabelText('Album') as HTMLInputElement).value).toBe('Kind Of Blue');
    type('Year', '1997');
    type('Album artist', ' Miles Davis ');
    type('Album', '');
    type('Title of song 1', 'So What (Take 2)');
    type('Track number of song 1', '7');
    type('Artists of song 1', 'Miles Davis; Bill Evans;');
    // Enter ends the typing, it doesn't start the download
    expect(fireEvent.keyDown(screen.getByLabelText('Year'), { key: 'Enter' })).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the songs' }));
    expect(screen.getByText('So What (Take 2)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download 1 song' }));
    await screen.findByText('Downloading Kind Of Blue.');
    expect(posts()[1].body).toEqual({
      url: URL_TEXT,
      songs: ['song2'],
      finished: null,
      edits: {
        // what is typed counts, also when the listing says the same
        album: { year: 1997, genre: 'Jazz', album_artist: 'Miles Davis' },
        tracks: [
          { youtube_id: 'song2', artists: ['A', 'B'], genre: 'Blues' },
          {
            youtube_id: 'song1',
            title: 'So What (Take 2)',
            artists: ['Miles Davis', 'Bill Evans'],
            track: 7,
          },
        ],
      },
    });
  });

  it('keeps earlier changes that are the same as the listing', async () => {
    const edits = {
      album: { album: 'Kind Of Blue' },
      tracks: [{ youtube_id: 'song1', title: 'Song 1', artists: ['Miles Davis'], track: 1 }],
    };
    answers['POST /api/music/preview/'] = [200, preview({ edits })];
    answers['POST /api/music/'] = [201, album()];
    open();
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Download 1 song' }));
    await screen.findByText('Downloading Kind Of Blue.');
    expect((posts()[1].body as { edits: object }).edits).toEqual(edits);
  });

  it('gives new songs of an album the year that the others have', async () => {
    answers['POST /api/music/preview/'] = [200, preview({ year: 1997 })];
    answers['POST /api/music/'] = [201, album()];
    open();
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Download 1 song' }));
    await screen.findByText('Downloading Kind Of Blue.');
    expect((posts()[1].body as { edits: object }).edits).toEqual({
      album: { year: 1997 },
      tracks: [],
    });
  });

  it('makes an album of a playlist, and has one set of fields for a song', async () => {
    answers['POST /api/music/preview/'] = [200, preview({ kind: 'playlist', artist: '' })];
    open();
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit metadata' }));
    expect(screen.getByText(/file the whole playlist as one album/)).toBeTruthy();
    expect(screen.getByLabelText('Album of song 2')).toBeTruthy();
    answers['POST /api/music/preview/'] = [200, preview({ kind: 'song', tracks: [track(1)] })];
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit metadata' }));
    expect(screen.getByLabelText('Track number')).toBeTruthy();
    expect(screen.queryByLabelText('Album of song 1')).toBeNull();
  });

  it('can be changed until utunes has the songs', async () => {
    const row = {
      state: 'returned',
      editable: true,
      edits: { album: 'Blue', album_artist: 'Miles', year: 1960 },
    };
    const songs = [
      track(1, {
        status: 'downloaded',
        message: '',
        landed_as: '',
        tags: { title: 'So What', artists: ['Miles', 'Bill'], album: 'Kind Of Blue', track: 1 },
        edits: { title: 'So What!' },
      }),
      track(2, { status: 'landed', message: '', landed_as: '' }),
    ];
    answers['GET /api/music/'] = list([album(row)]);
    answers['GET /api/music/1/'] = [200, album({ ...row, tracks: songs })];
    open();
    expect(await screen.findByText('Miles · 1960')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Blue' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('So What!')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit metadata' }));
    // there is only one left to change
    expect(screen.queryByLabelText('Title of song 2')).toBeNull();
    type('Title', '');
    type('Genre', 'Jazz');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('boom');
    answers['PUT /api/music/1/edits/'] = [
      200,
      album({ ...row, edits: { genre: 'Jazz' }, tracks: songs }),
    ];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Edit metadata' }));
    expect(sent.filter(item => item.call.startsWith('PUT'))[1].body).toEqual({
      album: { album: 'Blue', album_artist: 'Miles', year: 1960, genre: 'Jazz' },
      tracks: [],
      finished: null,
    });
    // the form begins with what was saved, not with what was loaded before
    expect((screen.getByLabelText('Genre') as HTMLInputElement).value).toBe('Jazz');
    expect((screen.getByLabelText('Album') as HTMLInputElement).value).toBe('Kind Of Blue');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('the list', () => {
  it('links to the review in utunes and says how far the others are', async () => {
    answers['GET /api/music/'] = list([
      album(),
      album({
        id: 2,
        title: 'B',
        state: 'landed',
        landed_count: 2,
        landed_at: new Date().toISOString(),
      }),
      album({ id: 5, title: 'E', state: 'landed', landed_count: 1 }),
      album({
        id: 3,
        title: 'C',
        state: 'downloading',
        downloaded_count: 1,
        job: { progress: { message: 'Song 2 of 2' } },
      }),
      album({ id: 4, title: 'D', state: 'returned', message: 'discarded in utunes' }),
    ]);
    open();
    const link = await screen.findByRole('link', { name: 'Waiting for you in utunes' });
    expect(link.getAttribute('href')).toBe('https://utunes.example/ingest/4/');
    expect(screen.getByText('In your library, just now')).toBeTruthy();
    expect(screen.getByText('1 of 2 songs in your library')).toBeTruthy();
    expect(screen.getByText('Song 2 of 2')).toBeTruthy();
    expect(screen.getByText('1 of 2 songs')).toBeTruthy();
    expect(screen.getByText('discarded in utunes')).toBeTruthy();
  });

  it('searches everything, also what is finished', async () => {
    open();
    await screen.findByRole('button', { name: 'Kind Of Blue' });
    expect(sent.some(item => item.call.includes('open=true'))).toBe(true);
    sent = [];
    answers['GET /api/music/'] = list([]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'coltrane' } });
    expect(await screen.findByText('Nothing you downloaded matches “coltrane”.')).toBeTruthy();
    const call = sent.find(item => item.call.includes('q=coltrane'))?.call;
    expect(call).not.toContain('open=true');
    expect(screen.getByRole('tab', { name: 'Everything' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Not finished' }));
    expect(await screen.findByText(/Nothing is on its way/)).toBeTruthy();
  });

  it('turns pages', async () => {
    answers['GET /api/music/'] = list([album()], 60);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Older' }));
    expect(await screen.findByText('Page 2 of 2')).toBeTruthy();
    expect(sent.some(item => item.call.includes('page=2'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Newer' }));
    expect(await screen.findByText('Page 1 of 2')).toBeTruthy();
  });

  it('retries, sends, and asks before it deletes copies', async () => {
    answers['GET /api/music/'] = list([
      album({ state: 'incomplete', actions: ['retry', 'send', 'remove'] }),
    ]);
    answers['POST /api/music/1/actions/'] = [200, album()];
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again: Kind Of Blue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send to utunes: Kind Of Blue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Don’t keep: Kind Of Blue' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('The record that you downloaded them stays');
    await waitFor(() => expect(posts()).toHaveLength(2));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete TA’s copies' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts().map(item => item.body)).toEqual([
      { action: 'retry' },
      { action: 'send' },
      { action: 'remove' },
    ]);
  });

  it('shows the songs of an album with when they were downloaded', async () => {
    answers['GET /api/music/1/'] = [
      200,
      album({
        tracks: [
          track(1, {
            status: 'landed',
            message: '',
            landed_as: '/library/1.m4a',
            downloaded_at: '2026-01-02T00:00:00Z',
          }),
          track(2, { status: 'failed', message: 'unavailable', landed_as: '' }),
        ],
      }),
    ];
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Kind Of Blue' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('/library/1.m4a')).toBeTruthy();
    expect(within(dialog).getByText('Failed: unavailable')).toBeTruthy();
    expect(within(dialog).getByText('Never')).toBeTruthy();
  });

  it('asks utunes right away, and says so when that fails', async () => {
    answers['POST /api/music/check/'] = [204, null];
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Check utunes now/ }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    delete answers['POST /api/music/check/'];
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: /Check utunes now/ }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: /Check utunes now/ }));
    await waitFor(() => expect(useNoticeStore.getState().notice).toContain('boom'));
  });

  it('says when the list can’t be loaded', async () => {
    delete answers['GET /api/music/'];
    open();
    expect((await screen.findByRole('alert')).textContent).toContain('boom');
  });
});

describe('settings', () => {
  it('tests the connection', async () => {
    answers['POST /api/music/setup/'] = [200, { ok: true, version: '1.2', error: null }];
    open(<MusicSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('✓ Connected to utunes 1.2')).toBeTruthy();
    answers['POST /api/music/setup/'] = [200, { ok: false, version: null, error: 'bad token' }];
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('✗ bad token')).toBeTruthy();
    delete answers['POST /api/music/setup/'];
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('✗ boom')).toBeTruthy();
  });

  it('names what is missing', async () => {
    answers['GET /api/music/setup/'] = [
      200,
      { ...SETUP, ready: false, folder_ok: false, missing: ['TA_UTUNES_URL', 'TA_UTUNES_TOKEN'] },
    ];
    open(<MusicSettings />);
    expect(await screen.findByText('TA_UTUNES_URL, TA_UTUNES_TOKEN')).toBeTruthy();
    expect(screen.getByText('TA can’t write to it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull();
  });
});

describe('finished metadata', () => {
  const LIBRARIES = 'GET /api/music/libraries/';
  const CHOICE = 'Metadata is finished: skip Pending in utunes';
  const finished = {
    library_id: 'j1',
    library: 'Jazz',
    folder: '',
    no_genre: false,
    placeholders_ok: false,
  };
  const refused = (changes = {}) =>
    album({
      finished,
      approval: 'given_up',
      approval_note: 'genre is missing',
      can_answer: true,
      tracks: [track(1, { status: 'downloaded', message: '', tags: { title: 'One', track: 1 } })],
      problems: [{ youtube_id: 'song1', field: 'genre', reason: 'missing' }],
      ...changes,
    });
  beforeEach(() => {
    answers[LIBRARIES] = [
      200,
      {
        available: true,
        error: '',
        libraries: [
          { id: 'j1', name: 'Jazz' },
          { id: 'r2', name: 'Rock' },
        ],
      },
    ];
    answers['GET /api/music/genres/'] = [200, ['Jazz', 'Jazz - Trombone']];
    answers['POST /api/music/preview/'] = [200, preview()];
    answers['POST /api/music/'] = [201, album()];
  });
  const edit = async () => {
    open();
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit metadata' }));
  };

  it('is offered only when utunes lets TA do it', async () => {
    answers[LIBRARIES] = [200, { available: false, error: 'utunes is away', libraries: [] }];
    await edit();
    expect(await screen.findByText('utunes is away')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: CHOICE })).toBeNull();
  });

  it('is off, and sends the library and the genres of utunes when it is on', async () => {
    await edit();
    const choice = await screen.findByRole('checkbox', { name: CHOICE });
    expect((choice as HTMLInputElement).checked).toBe(false);
    fireEvent.click(choice);
    expect(screen.getByText(/Still empty: genre/)).toBeTruthy();
    // a library has to be chosen
    const library = screen.getByLabelText('Library') as HTMLSelectElement;
    expect(library.checkValidity()).toBe(false);
    fireEvent.change(library, { target: { value: 'j1' } });
    await screen.findByRole('option', { name: 'Jazz - Trombone' });
    fireEvent.change(screen.getByLabelText('Genre'), { target: { value: 'Jazz - Trombone' } });
    // a new one may be typed, one that exists is written as the library has it
    type('A new genre', 'jazz');
    fireEvent.keyDown(screen.getByLabelText('A new genre'), { key: 'Enter' });
    type('A new genre', 'Bebop');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Jazz - Trombone' }));
    expect(screen.queryByText(/Still empty/)).toBeNull();
    // only for an album with several
    expect(screen.queryByLabelText('Disc of song 2')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'More than one disc' }));
    type('Disc of song 2', '2');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the songs' }));
    expect(screen.getByText('Finished metadata, for Jazz')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download 1 song' }));
    await screen.findByText('Downloading Kind Of Blue.');
    expect(posts()[1].body).toEqual({
      url: URL_TEXT,
      songs: ['song2'],
      edits: { album: { genre: 'Jazz; Bebop' }, tracks: [{ youtube_id: 'song2', disc: 2 }] },
      finished,
    });
  });

  it('can be without a genre, on purpose, and without discs again', async () => {
    await edit();
    fireEvent.click(await screen.findByRole('checkbox', { name: CHOICE }));
    fireEvent.change(screen.getByLabelText('Library'), { target: { value: 'j1' } });
    type('A new genre', 'Bebop');
    fireEvent.blur(screen.getByLabelText('A new genre'));
    expect(screen.getByRole('list', { name: 'Genres' }).textContent).toContain('Bebop');
    fireEvent.click(screen.getByRole('checkbox', { name: 'No genre, on purpose' }));
    expect(screen.queryByRole('list', { name: 'Genres' })).toBeNull();
    const discs = screen.getByRole('checkbox', { name: 'More than one disc' });
    fireEvent.click(discs);
    type('Disc of song 1', '1');
    fireEvent.click(discs);
    fireEvent.click(screen.getByRole('button', { name: 'Download 1 song' }));
    await screen.findByText('Downloading Kind Of Blue.');
    expect(posts()[1].body).toMatchObject({
      edits: { album: {}, tracks: [] },
      finished: { ...finished, no_genre: true },
    });
  });

  it('says that the songs of a playlist need numbers', async () => {
    answers['POST /api/music/preview/'] = [200, preview({ kind: 'playlist' })];
    await edit();
    fireEvent.click(await screen.findByRole('checkbox', { name: CHOICE }));
    expect(screen.getByText(/track number of 2 songs/)).toBeTruthy();
    type('Album', 'Mix');
    expect(screen.queryByText(/track number of/)).toBeNull();
  });

  it('shows why utunes refused, and sends the answer', async () => {
    answers['GET /api/music/'] = list([refused()]);
    answers['GET /api/music/1/'] = [200, refused({ folders: ['/a', '/b'] })];
    answers['PUT /api/music/1/edits/'] = [200, refused()];
    answers['POST /api/music/check/'] = [204, null];
    open();
    expect(await screen.findByText('On the Pending page: genre is missing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fill in: Kind Of Blue' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Fill it in here' }));
    const genre = await within(dialog).findByLabelText('Genre');
    expect(genre.getAttribute('aria-invalid')).toBe('true');
    // it was chosen, there is nothing to switch off
    expect(within(dialog).queryByRole('checkbox', { name: CHOICE })).toBeNull();
    await within(dialog).findByRole('option', { name: 'Jazz - Trombone' });
    fireEvent.change(genre, { target: { value: 'Jazz' } });
    // the folders are those of the library that was refused
    const library = within(dialog).getByLabelText('Library');
    fireEvent.change(library, { target: { value: 'r2' } });
    expect(within(dialog).queryByLabelText('Folder')).toBeNull();
    fireEvent.change(library, { target: { value: 'j1' } });
    const folder = within(dialog).getByLabelText('Folder') as HTMLSelectElement;
    expect(folder.checkValidity()).toBe(false);
    fireEvent.change(folder, { target: { value: '/b' } });
    answers['GET /api/music/1/'] = [
      200,
      refused({ approval: 'approved', approval_note: '', can_answer: false }),
    ];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to utunes again' }));
    expect(await within(dialog).findByText('Approved, ready to land')).toBeTruthy();
    expect(sent.find(item => item.call.startsWith('PUT'))?.body).toEqual({
      album: { genre: 'Jazz' },
      tracks: [],
      finished: { ...finished, folder: '/b' },
    });
    expect(posts().map(item => item.call)).toEqual(['POST /api/music/check/']);
  });

  it('asks whether names like "Audio Track" are right', async () => {
    const problems = [
      { youtube_id: 'song1', field: 'title', reason: 'placeholder' },
      { youtube_id: 'song1', field: 'disc', reason: 'guessed' },
    ];
    // the library is gone and the token was changed: what was chosen is still shown
    answers[LIBRARIES] = [200, { available: false, error: '', libraries: [] }];
    answers['GET /api/music/'] = list([refused()]);
    answers['GET /api/music/1/'] = [200, refused({ problems })];
    answers['PUT /api/music/1/edits/'] = [400, { error: 'try again in a minute' }];
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Fill in: Kind Of Blue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fill it in here' }));
    expect(await screen.findByText(/isn’t allowed to approve/)).toBeTruthy();
    expect((screen.getByLabelText('Library') as HTMLSelectElement).value).toBe('j1');
    expect(screen.getByLabelText('Title').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Disc').getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('checkbox', { name: /Audio Track/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send to utunes again' }));
    expect((await screen.findByRole('alert')).textContent).toContain('in a minute');
    expect(sent.find(item => item.call.startsWith('PUT'))?.body).toMatchObject({
      finished: { placeholders_ok: true },
    });
  });
});
