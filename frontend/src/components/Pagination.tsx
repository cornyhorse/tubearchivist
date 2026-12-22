import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

export type PaginationType = {
  page_size?: number;
  page_from?: number;
  prev_pages?: false | number[];
  current_page: number;
  max_hits?: boolean;
  params?: string;
  last_page?: number | false;
  next_pages?: number[];
  total_hits?: number;
};

interface Props {
  pagination: PaginationType;
  setPage: (page: number) => void;
}

/** the pages around the current one; the arrow keys turn them too */
const Pagination = ({ pagination, setPage }: Props) => {
  const [searchParams] = useSearchParams();
  const playing = searchParams.get('videoId') !== null;

  // the first page is 0 in the address and 1 to people
  const current = Number(pagination.current_page) || 1;
  const before = pagination.prev_pages || [];
  const after = pagination.next_pages ?? [];
  const last = Number(pagination.last_page) || 0;
  // next_pages leaves out the last page
  const next = after[0] ?? (last > current ? last : null);

  useEffect(() => {
    const goTo = (page: number) => setPage(page === 1 ? 0 : page);
    const onKey = (event: KeyboardEvent) => {
      // the player uses the arrows itself, and in a field they move the cursor
      if (playing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest?.(
          'input, textarea, select, video, [contenteditable="true"], [role="tablist"], [role="dialog"]',
        )
      ) {
        return;
      }
      if (event.code === 'ArrowRight' && next !== null) goTo(next);
      if (event.code === 'ArrowLeft' && current > 1) goTo(current - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, next, playing, setPage]);

  if (current === 1 && next === null) return null;

  const pageButton = (page: number, label?: string) => (
    <button
      key={label ?? page}
      type="button"
      aria-label={label ? undefined : `Page ${page}`}
      onClick={() => setPage(page === 1 ? 0 : page)}
    >
      {label ?? page}
    </button>
  );

  return (
    <nav className="pagination" aria-label="Pages">
      {current > 1 && !before.includes(1) && pageButton(1, 'First')}
      {before.map(page => pageButton(page))}
      <button type="button" aria-current="page" aria-label={`Page ${current}, this page`}>
        {current}
      </button>
      {after.map(page => pageButton(page))}
      {last > current &&
        !after.includes(last) &&
        pageButton(last, pagination.max_hits ? `Page ${last}` : `Last (${last})`)}
    </nav>
  );
};

export default Pagination;
