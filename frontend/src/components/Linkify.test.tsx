import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CommentBox, { CommentsType } from './CommentBox';
import Highlighted from './Highlighted';
import Linkify from './Linkify';

afterEach(cleanup);

const HTML = '<img src="https://evil.example/x.png"><div style="position:fixed">hi</div>';

describe('Linkify', () => {
  it('shows HTML as text', () => {
    const { container } = render(<Linkify>{HTML}</Linkify>);
    expect(container.querySelector('img, div div, [style]')).toBeNull();
    expect(container.textContent).toBe(HTML);
  });

  it('makes links, line breaks and timestamps', () => {
    const onTimestampClick = vi.fn();
    const { container } = render(
      <Linkify onTimestampClick={onTimestampClick}>
        {'1:02 start\nhttps://a.example/?a=1&b=2'}
      </Linkify>,
    );
    expect(container.querySelectorAll('br')).toHaveLength(1);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('https://a.example/?a=1&b=2');
    expect(link.getAttribute('rel')).toContain('noopener');
    fireEvent.click(screen.getByRole('button', { name: '1:02' }));
    expect(onTimestampClick).toHaveBeenCalledWith(62);
  });

  it('keeps timestamps as text where there is no player', () => {
    render(<Linkify>1:02 start</Linkify>);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Highlighted', () => {
  it('marks what the server found and nothing else', () => {
    const { container } = render(
      <Highlighted>
        {`a <span class="settings-current">train</span> ${HTML} <span class="other">x</span>`}
      </Highlighted>,
    );
    expect(container.querySelectorAll('.settings-current')).toHaveLength(1);
    expect(container.querySelector('.settings-current')?.textContent).toBe('train');
    expect(container.querySelector('img, .other')).toBeNull();
    expect(container.textContent).toBe(`a train ${HTML} <span class="other">x</span>`);
  });
});

describe('CommentBox', () => {
  const comment = (comment_timestamp: number | null) =>
    ({
      comment_id: 'c',
      comment_text: 'Nice',
      comment_author: 'Ann',
      comment_likecount: 0,
      comment_timestamp,
    }) as CommentsType;

  it('has a date only when there is one', () => {
    const { container, rerender } = render(<CommentBox comment={comment(1767268800)} />);
    expect(container.textContent).toContain('2026');
    rerender(<CommentBox comment={comment(null)} />);
    expect(container.textContent).toBe('AnnNice');
  });
});
