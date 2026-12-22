import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryRouter,
  Outlet,
  Route,
  Routes,
  useLocation,
  useSearchParams,
} from 'react-router-dom';
import Download from './Download';

const answer = (data: unknown) => Promise.resolve({ data, status: 200 });
vi.mock('../api/loader/loadDownloadQueue', () => ({
  default: () => answer({ data: [], paginate: { total_hits: 0 } }),
}));
vi.mock('../api/loader/loadDownloadAggs', () => ({
  default: () => answer({ buckets: [{ key: ['Trains', 'UC1'], doc_count: 2 }] }),
}));
vi.mock('../components/Notifications', () => ({ default: () => null }));

// sets the page the way Base does
const Layout = () => {
  const [, setSearchParams] = useSearchParams();
  const setCurrentPage = () =>
    setSearchParams(params => {
      params.delete('page');
      return params;
    });
  return (
    <>
      <p data-testid="address">{useLocation().search}</p>
      <Outlet context={{ currentPage: 0, setCurrentPage }} />
    </>
  );
};

describe('Download', () => {
  afterEach(cleanup);

  it('keeps the chosen filter in the address and goes back to page one', async () => {
    render(
      <MemoryRouter initialEntries={['/?ignored=true&page=3']}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Download />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('option', { name: /Trains/ });
    fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'UC1' } });
    await waitFor(() =>
      expect(screen.getByTestId('address').textContent).toBe('?ignored=true&channel=UC1'),
    );
    fireEvent.change(screen.getByLabelText('Errors'), { target: { value: 'true' } });
    await waitFor(() =>
      expect(screen.getByTestId('address').textContent).toBe(
        '?ignored=true&channel=UC1&error=true',
      ),
    );
  });
});
