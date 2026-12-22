import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPages from './AdminPages';
import EmbyNumberingSelect from './EmbyNumberingSelect';
import Notice from './Notice';
import Notifications from './Notifications';
import WatchedCheckBox from './WatchedCheckBox';
import { useNoticeStore } from '../stores/NoticeStore';
import { useUserAccountStore } from '../stores/UserAccountStore';

const loadNotifications = vi.fn();
vi.mock('../api/loader/loadNotifications', () => ({ default: () => loadNotifications() }));
const loadAccount = vi.fn();
vi.mock('../api/loader/loadUserAccount', () => ({ default: () => loadAccount() }));
const saveNumbering = vi.fn();
vi.mock('../api/actions/updateEmbyNumbering', async importOriginal => ({
  ...(await importOriginal<object>()),
  default: () => saveNumbering(),
}));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  useNoticeStore.getState().setNotice('');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('small controls that fail', () => {
  it('say why, can be used again, and don’t pretend it worked', async () => {
    const onDone = vi.fn();
    const onSaved = vi.fn();
    saveNumbering.mockRejectedValue({ status: 500, message: 'no numbers' });
    render(
      <>
        <Notice />
        <WatchedCheckBox
          watched={false}
          onClick={() => Promise.reject({ status: 404, message: 'video not found' })}
          onDone={onDone}
        />
        <EmbyNumberingSelect
          kind="channel"
          id="UC1"
          value="date"
          options={['date', 'year_frozen']}
          onSaved={onSaved}
        />
      </>,
    );
    const watched = screen.getByRole('button') as HTMLButtonElement;
    fireEvent.click(watched);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not found'));
    expect(watched.disabled).toBe(false);
    expect(onDone).not.toHaveBeenCalled();

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'year_frozen' } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('no numbers'));
    expect(select.disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Notifications', () => {
  it('takes a failed request for neither busy nor done', async () => {
    vi.useFakeTimers();
    const setShouldRefresh = vi.fn();
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    loadNotifications.mockRejectedValue({ status: 500, message: 'x' });
    render(<Notifications pageName="all" update setShouldRefresh={setShouldRefresh} />);
    await pass(1100);
    expect(loadNotifications).toHaveBeenCalledTimes(1);
    // not every second, as while something runs
    await pass(5000);
    expect(loadNotifications).toHaveBeenCalledTimes(1);
    expect(setShouldRefresh).not.toHaveBeenCalled();

    loadNotifications.mockResolvedValue({
      data: [{ id: 'n', title: 'Checking', messages: ['a'], progress: 0.5, level: 'info' }],
    });
    await pass(15000);
    await pass(3000);
    // the lists under it aren't loaded again every second
    expect(setShouldRefresh.mock.calls).toEqual([[false]]);
    loadNotifications.mockResolvedValue({ data: [] });
    await pass(1000);
    expect(setShouldRefresh.mock.calls).toEqual([[false], [true]]);
    await pass(40000);
    expect(setShouldRefresh).toHaveBeenCalledTimes(2);
  });
});

describe('AdminPages without an account', () => {
  it('says so and tries again instead of staying blank', async () => {
    useUserAccountStore.setState({ userAccount: null, accountFailed: true });
    loadAccount
      .mockRejectedValueOnce({ status: 500, message: 'boom' })
      .mockResolvedValue({ data: { is_staff: true } });
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<AdminPages />}>
            <Route index element={<p>secret form</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('boom'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('secret form')).toBeTruthy());
  });
});
