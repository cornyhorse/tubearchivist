import { describe, expect, it } from 'vitest';
import { hasKeyword, toSearchQuery } from './searchQuery';
import { toBulkParams } from './bulkFilter';

describe('toSearchQuery', () => {
  it.each([
    ['', 'video', ''],
    ['   ', 'all', ''],
    [' trains ', 'all', 'trains'],
    ['trains', 'channel', 'channel:trains'],
    // the person's own syntax wins over the chosen kind
    ['video:trains active:no', 'channel', 'video:trains active:no'],
    ['Full: hello', 'video', 'Full: hello'],
    // a colon in a title isn't a keyword
    ['Trains: part 2', 'video', 'video:Trains: part 2'],
  ] as const)('%s as %s', (term, kind, query) => {
    expect(toSearchQuery(term, kind)).toBe(query);
  });

  it('knows the keywords', () => {
    expect(hasKeyword('playlist:x')).toBe(true);
    expect(hasKeyword('my playlist:x')).toBe(false);
  });
});

describe('toBulkParams', () => {
  it('sends the filters that are set, encoded once', () => {
    expect(
      toBulkParams({ filter: 'pending', channel: null, vid_type: null, error: 'true', q: 'a & b' }),
    ).toBe('filter=pending&error=true&q=a+%26+b');
  });
});
