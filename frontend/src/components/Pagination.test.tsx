import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Pagination, { PaginationType } from './Pagination';

afterEach(cleanup);

const show = (pagination: PaginationType) => {
  const setPage = vi.fn();
  render(
    <MemoryRouter>
      <Pagination pagination={pagination} setPage={setPage} />
    </MemoryRouter>,
  );
  return setPage;
};
const arrow = (code: string, target: Element | Window = window) =>
  fireEvent.keyDown(target, { code });

describe('Pagination', () => {
  it('is absent when there is one page, and the arrows do nothing', () => {
    const setPage = show({ current_page: 0, next_pages: [], last_page: false, total_hits: 5 });
    expect(screen.queryByRole('navigation')).toBeNull();
    arrow('ArrowRight');
    arrow('ArrowLeft');
    expect(setPage).not.toHaveBeenCalled();
  });

  it('reaches the second of two pages, which the server only sends as the last', () => {
    const setPage = show({ current_page: 0, next_pages: [], last_page: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Last (2)' }));
    expect(setPage).toHaveBeenLastCalledWith(2);
    arrow('ArrowRight');
    expect(setPage).toHaveBeenCalledTimes(2);
  });

  it('goes back to the first page as page 0', () => {
    const setPage = show({ current_page: 2, prev_pages: [], next_pages: [3], last_page: 4 });
    arrow('ArrowLeft');
    expect(setPage).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole('button', { name: 'First' }));
    expect(setPage).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    expect(setPage).toHaveBeenLastCalledWith(3);
  });

  it('stops at the last page', () => {
    const setPage = show({ current_page: 4, prev_pages: [2, 3], next_pages: [], last_page: false });
    arrow('ArrowRight');
    expect(setPage).not.toHaveBeenCalled();
  });
});
