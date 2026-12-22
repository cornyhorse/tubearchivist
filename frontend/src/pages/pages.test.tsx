import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Channels from './Channels';
import Home from './Home';
import Login from './Login';
import SettingsMaintenance from './SettingsMaintenance';
import SettingsUser from './SettingsUser';
import SettingsYouTube from './SettingsYouTube';
import { useNoticeStore } from '../stores/NoticeStore';
import { useUserAccountStore } from '../stores/UserAccountStore';
import { useUserConfigStore } from '../stores/UserConfigStore';

/** answers by "METHOD path"; anything else is a 500 */
let answers: Record<string, [number, unknown] | (() => [number, unknown])>;
let sent: { call: string; body: unknown }[];

const channel = (id: string) => ({
  channel_id: id,
  channel_name: `Channel ${id}`,
  channel_subscribed: true,
  channel_subs: 1,
  emby_tags: [],
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  sent = [];
  answers = {
    'GET /api/notification/': [200, []],
    'GET /api/user/me/': [200, {}],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      const call = `${init?.method ?? 'GET'} ${path}`;
      sent.push({ call, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const found = answers[call] ?? answers[call.split('?')[0]] ?? [500, { error: 'boom' }];
      const [status, body] = typeof found === 'function' ? found() : found;
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    }),
  );
  window.scrollTo = vi.fn() as never;
  useNoticeStore.getState().setNotice('');
  useUserAccountStore.setState({ userAccount: { is_staff: true, is_superuser: true } as never });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = (page: React.ReactNode) =>
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<Outlet context={{ currentPage: 0, setCurrentPage: vi.fn() }} />}>
          <Route index element={page} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe('Channels', () => {
  beforeEach(() => {
    const { userConfig, setUserConfig } = useUserConfigStore.getState();
    setUserConfig({ ...userConfig, view_style_channel: 'table' });
    answers['GET /api/channel/'] = [200, { data: ['UC1', 'UC2'].map(channel), paginate: {} }];
    answers['GET /api/download/rule/'] = [200, null];
    answers['GET /api/emby/tags/'] = [200, { tags: ['Kids'] }];
  });

  it('keeps the other tags a channel has on the server, and writes nothing it can’t read', async () => {
    // the list on screen doesn't know about this tag
    answers['GET /api/channel/UC1/'] = [200, { ...channel('UC1'), emby_tags: ['Other'] }];
    answers['POST /api/channel/UC1/'] = [200, {}];
    vi.mocked(fetch).mockClear();
    open(<Channels />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all on this page' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show to Kids' }));

    await waitFor(() => expect(useNoticeStore.getState().notice).toContain('1 of 2 failed: boom'));
    expect(sent.filter(item => item.call.startsWith('POST'))).toEqual([
      { call: 'POST /api/channel/UC1/', body: { emby_tags: ['Other', 'Kids'] } },
    ]);
    // still selected, to try again
    expect(screen.getByRole('button', { name: 'Show to Kids' })).toBeTruthy();
  });

  it('says when the list can’t be loaded', async () => {
    delete answers['GET /api/channel/'];
    open(<Channels />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('boom'));
  });
});

describe('Home', () => {
  it('shows an error with a retry instead of a spinner', async () => {
    const { userConfig, setUserConfig } = useUserConfigStore.getState();
    setUserConfig({ ...userConfig, home_layout: 'default' } as never);
    open(<Home />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('boom'));
    answers['GET /api/video/'] = [200, { data: [], paginate: {} }];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('Login', () => {
  it('says to wait after too many attempts', async () => {
    answers['POST /api/user/login/'] = [
      429,
      { error: 'Too many failed logins, try again in 15 minutes' },
    ];
    open(<Login />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'Too many failed logins, try again in 15 minutes',
      ),
    );
  });
});

describe('SettingsUser', () => {
  it('offers no page size the server refuses', async () => {
    open(<SettingsUser />);
    const field = screen.getByLabelText('Items per page') as HTMLInputElement;
    fireEvent.change(field, { target: { value: '501' } });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    answers['POST /api/user/me/'] = [400, { page_size: ['Not today.'] }];
    fireEvent.change(field, { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Not saved: page size: Not today.')).toBeTruthy());
  });
});

describe('SettingsYouTube', () => {
  it('says why a cookie isn’t saved and keeps the text', async () => {
    answers['GET /api/appsettings/cookie/'] = [200, { cookie_enabled: false }];
    answers['PUT /api/appsettings/cookie/'] = [400, { error: '[cookie]: import failed' }];
    open(<SettingsYouTube />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add cookie…' }));
    const text = screen.getByLabelText('Cookie (Netscape format)') as HTMLTextAreaElement;
    fireEvent.change(text, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save cookie' }));
    await waitFor(() => expect(screen.getByText(/import failed/)).toBeTruthy());
    expect(text.value).toBe('abc');
    await act(async () => {});
  });
});

describe('SettingsMaintenance', () => {
  it('removes many videos in a rescan only when that is allowed', async () => {
    answers['POST /api/appsettings/rescan-filesystem/'] = [200, {}];
    open(<SettingsMaintenance />);
    const rescan = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rescan the files…' }));
      fireEvent.click(screen.getByRole('button', { name: 'Rescan the files' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      return sent.findLast(item => item.call.includes('rescan'))?.body;
    };
    expect(await rescan()).toMatchObject({ allow_large_removal: false });
    cleanup();
    open(<SettingsMaintenance />);
    // only the rescan has it, not the import
    fireEvent.click(screen.getByRole('checkbox', { name: 'Allow removing many videos' }));
    expect(await rescan()).toMatchObject({ allow_large_removal: true });
  });

  it('says when a job can’t be started', async () => {
    open(<SettingsMaintenance />);
    fireEvent.click(screen.getByRole('button', { name: 'Start backup' }));
    await waitFor(() => expect(useNoticeStore.getState().notice).toContain('boom'));
    expect(screen.getByRole('button', { name: 'Start backup' })).toBeTruthy();
  });
});
