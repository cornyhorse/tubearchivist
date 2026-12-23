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
  actions: [],
  track_count: 2,
  downloaded_count: 2,
  landed_count: 0,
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
  ...changes,
});
const preview = (changes = {}) => ({
  source_id: 'OLAK5uy_1',
  kind: 'album',
  title: 'Kind Of Blue',
  artist: 'Miles Davis',
  cover_url: '',
  tracks: [track(1, { downloaded_at: '2026-01-02T00:00:00Z' }), track(2)],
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
  fireEvent.change(await screen.findByRole('textbox', { name: /Paste a link/ }), {
    target: { value: ` ${URL_TEXT} ` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Look it up' }));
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
    fireEvent.click(screen.getByRole('checkbox', { name: /1 song you downloaded before/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Download 2 songs' }));
    expect(await screen.findByText('Downloading Kind Of Blue.')).toBeTruthy();
    expect(posts()).toEqual([
      { call: 'POST /api/music/preview/', body: { url: URL_TEXT } },
      { call: 'POST /api/music/', body: { url: URL_TEXT, again: true } },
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
    fireEvent.change(screen.getByRole('textbox', { name: /Paste a link/ }), {
      target: { value: 'https://music.youtube.com/watch?v=other' },
    });
    answer([200, preview()]);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole('article')).toBeNull();
    const button = screen.getByRole('button', { name: 'Look it up' });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('points to the settings when it isn’t set up; the record is still there', async () => {
    answers['GET /api/music/setup/'] = [200, { ...SETUP, ready: false }];
    open();
    const link = await screen.findByRole('link', { name: 'See what’s missing' });
    expect(link.getAttribute('href')).toBe('/settings/media-server/#music');
    expect(screen.queryByRole('textbox', { name: /Paste a link/ })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Kind Of Blue' })).toBeTruthy();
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
