export type SearchKind = 'all' | 'video' | 'channel' | 'playlist' | 'full';

const KEYWORD = /^\s*(simple|video|channel|playlist|full):/i;

/** the user typed the server's own syntax, e.g. "video:trains active:no" */
export const hasKeyword = (term: string) => KEYWORD.test(term);

/** the term as the server's search syntax wants it; empty when there's nothing to search */
export const toSearchQuery = (term: string, kind: SearchKind) => {
  const words = term.trim();
  if (!words || kind === 'all' || hasKeyword(words)) return words;
  return `${kind}:${words}`;
};
