type TextPart =
  | { kind: 'text' | 'link'; text: string }
  | { kind: 'timestamp'; text: string; seconds: number };

const PATTERN = /https?:\/\/[^\s<>"“”«»]+|(?:\d+:)?\d{1,2}:\d{1,2}(?!\S)/gi;

const CLOSING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const count = (text: string, char: string) => text.split(char).length - 1;

/** the address without the punctuation and closing brackets that belong to the sentence */
const trimUrl = (url: string) => {
  let end = url.length;
  for (; end > 0; end--) {
    const last = url[end - 1];
    if (/[.,;:!?'’*…]/.test(last)) continue;
    const opening = CLOSING[last];
    const kept = url.slice(0, end);
    // a bracket opened inside the address is part of it, as in …/Train_(film)
    if (opening && count(kept, last) > count(kept, opening)) continue;
    break;
  }
  return url.slice(0, end);
};

const toSeconds = (timestamp: string) =>
  timestamp.split(':').reduce((total, part) => total * 60 + Number(part), 0);

/** plain text as pieces: http(s) links, timestamps standing alone, and the text between */
const linkifyText = (text: string): TextPart[] => {
  const parts: TextPart[] = [];
  let at = 0;
  const add = (kind: 'text' | 'link', piece: string) => {
    if (piece) parts.push({ kind, text: piece });
  };

  for (const match of text.matchAll(PATTERN)) {
    const isLink = /^http/i.test(match[0]);
    const piece = isLink ? trimUrl(match[0]) : match[0];
    // a bare "https://" is no link, and a time has to stand alone
    if (isLink && !/^https?:\/\/[^/]/i.test(piece)) continue;
    if (!isLink && /\S/.test(text[match.index - 1] ?? '')) continue;
    add('text', text.slice(at, match.index));
    if (isLink) add('link', piece);
    else parts.push({ kind: 'timestamp', text: piece, seconds: toSeconds(piece) });
    at = match.index + piece.length;
  }
  add('text', text.slice(at));
  return parts;
};

export default linkifyText;
