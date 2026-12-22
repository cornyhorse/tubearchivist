import { describe, expect, it } from 'vitest';
import linkifyText from './linkifyText';

const links = (text: string) =>
  linkifyText(text)
    .filter(part => part.kind === 'link')
    .map(part => part.text);

describe('linkifyText', () => {
  it.each([
    ['see https://a.example/x.', 'https://a.example/x'],
    ['(https://a.example/x)', 'https://a.example/x'],
    ['[https://a.example/x], and', 'https://a.example/x'],
    ['<https://a.example/x>', 'https://a.example/x'],
    ['"https://a.example/x"', 'https://a.example/x'],
    ['https://a.example/Train_(film)', 'https://a.example/Train_(film)'],
    ['(https://a.example/Train_(film)).', 'https://a.example/Train_(film)'],
    ['https://a.example/?a=1&b=2#c', 'https://a.example/?a=1&b=2#c'],
  ])('finds the link in %s', (text, link) => {
    expect(links(text)).toEqual([link]);
  });

  it('links nothing but http and https', () => {
    expect(links('javascript:alert(1) data:text/html,x ftp://a.example https://')).toEqual([]);
  });

  it('keeps every character', () => {
    const text = 'Intro 0:00\n(see https://a.example/x), 1:02:03 end 12:34.5 a1:23 !';
    const parts = linkifyText(text);
    expect(parts.map(part => part.text).join('')).toBe(text);
    expect(parts.flatMap(part => (part.kind === 'timestamp' ? [part.seconds] : []))).toEqual([
      0, 3723,
    ]);
  });
});
