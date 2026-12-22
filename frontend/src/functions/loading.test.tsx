import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoadError from '../components/LoadError';
import { rootShouldRevalidate } from '../configuration/routes/rootLoader';
import loadPage from './loadPage';
import useLoad from './useLoad';
import usePolling from './usePolling';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** requests that are answered by hand, in any order */
const requests = () => {
  const answers: Record<string, { resolve: (v: string) => void; reject: (e: unknown) => void }> =
    {};
  const load = vi.fn(
    (id: string) =>
      new Promise<string>((resolve, reject) => {
        answers[id] = { resolve, reject };
      }),
  );
  return { load, answers };
};

const Page = ({ load }: { load: (id: string) => Promise<string> }) => {
  const [id, setId] = useState('a');
  const { data, error, reload } = useLoad(
    useCallback(() => load(id), [load, id]),
    { key: id },
  );
  return (
    <>
      <button onClick={() => setId('b')}>go to b</button>
      <LoadError error={error} retry={reload} />
      <p data-testid="data">{data ?? 'nothing'}</p>
    </>
  );
};

const shown = () => screen.getByTestId('data').textContent;

describe('useLoad', () => {
  it('drops an answer that comes after a newer question', async () => {
    const { load, answers } = requests();
    render(<Page load={load} />);
    fireEvent.click(screen.getByText('go to b'));
    await act(async () => answers.b.resolve('about b'));
    await act(async () => answers.a.resolve('about a'));
    expect(shown()).toBe('about b');
  });

  it('never shows the data of another key', async () => {
    const { load, answers } = requests();
    render(<Page load={load} />);
    await act(async () => answers.a.resolve('about a'));
    expect(shown()).toBe('about a');
    fireEvent.click(screen.getByText('go to b'));
    expect(shown()).toBe('nothing');
    await act(async () => answers.b.reject({ status: 500, message: 'boom' }));
    expect(shown()).toBe('nothing');
    expect(screen.getByRole('alert').textContent).toContain('boom');
  });

  it('shows an error with a retry', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce({ status: 500, message: 'boom' })
      .mockResolvedValue('fine');
    render(<Page load={load} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('boom'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(shown()).toBe('fine'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('usePolling', () => {
  it('rests while the page is hidden and catches up when it is back', () => {
    vi.useFakeTimers();
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const poll = vi.fn();
    const Probe = () => {
      usePolling(poll, 1000);
      return null;
    };
    render(<Probe />);
    vi.advanceTimersByTime(5000);
    expect(poll).not.toHaveBeenCalled();
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(poll).toHaveBeenCalledTimes(2);
  });
});

describe('loadPage', () => {
  it('reloads once when the file of a page is gone, then gives up', async () => {
    const reload = vi.fn();
    const gone = async () => Promise.reject(new Error('404'));
    loadPage('X', gone, reload);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await expect(loadPage('X', gone, reload)).rejects.toThrow('404');
    expect(reload).toHaveBeenCalledTimes(1);
    // a page that loads starts over
    await expect(loadPage('X', async () => 'page', reload)).resolves.toBe('page');
    loadPage('X', gone, reload);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });
});

describe('the root loader', () => {
  it('doesn’t run again when only the address changes', async () => {
    // Node's Request doesn't take the AbortSignal of jsdom
    vi.stubGlobal(
      'Request',
      class {
        method = 'GET';
        constructor(
          public url: string,
          { signal }: RequestInit,
        ) {
          Object.assign(this, { signal });
        }
      },
    );
    const loader = vi.fn(async () => null);
    const router = createMemoryRouter([
      {
        path: '/',
        loader,
        shouldRevalidate: rootShouldRevalidate,
        element: (
          <>
            <Link to="/?videoId=v1">play</Link>
            <Outlet />
          </>
        ),
      },
      { path: '/login', element: <Link to="/">sign in</Link> },
    ]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByText('play'));
    await waitFor(() => expect(router.state.location.search).toBe('?videoId=v1'));
    await waitFor(() => expect(router.state.navigation.state).toBe('idle'));
    expect(loader).toHaveBeenCalledTimes(1);
    // but it does after signing in again
    await act(async () => router.navigate('/login'));
    fireEvent.click(await screen.findByText('sign in'));
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
  });
});
