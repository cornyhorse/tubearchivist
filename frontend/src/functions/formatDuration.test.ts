import { describe, expect, it } from 'vitest';
import formatDuration from './formatDuration';

describe('formatDuration', () => {
  it.each([
    [0, '0 minutes'],
    [60, '1 minute'],
    [3540, '59 minutes'],
    [3599, '1 hour'],
    [47 * 3600, '47 hours'],
    [48 * 3600, '2 days'],
    [21 * 86400, '21 days'],
  ])('%i seconds', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
