import { describe, expect, it } from 'vitest';
import formatDate from './formatDates';

const shown = (date: Date) => Intl.DateTimeFormat(navigator.language).format(date);

describe('formatDate', () => {
  it.each(['2026-03-05', '2026-03-05T00:00:00Z', '2026-03-05T00:00:00+00:00'])(
    'keeps the day of %s in every time zone',
    text => {
      expect(formatDate(text)).toBe(shown(new Date(2026, 2, 5)));
    },
  );

  it('reads a moment in local time', () => {
    expect(formatDate('2026-03-05T12:34:56Z')).toBe(shown(new Date('2026-03-05T12:34:56Z')));
    expect(formatDate(0)).toBe(shown(new Date(0)));
  });
});
