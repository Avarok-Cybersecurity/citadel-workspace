/**
 * Where the web addresses are in a message typed as plain text: what is a link, where it ends,
 * and what must not become one. The same endings GFM gives a markdown message's bare addresses.
 */
import { describe, expect, it } from 'vitest';
import { findLinks, type LinkSpan } from '../find-links';

const found = (text: string): [string, string][] =>
  findLinks(text).map((l: LinkSpan): [string, string] => [text.slice(l.start, l.end), l.href]);

describe('findLinks', () => {
  it.each([
    ['https://example.com/', 'https://example.com/'],
    ['see https://example.com/a?b=c#d now', 'https://example.com/a?b=c#d'],
    ['url=https://example.com/', 'https://example.com/'],
    ['Read it at https://example.com/a.', 'https://example.com/a'],
    ['(https://example.com/a)', 'https://example.com/a'],
    ['https://en.wikipedia.org/wiki/Rust_(language)', 'https://en.wikipedia.org/wiki/Rust_(language)'],
    ['"https://example.com/a", he said', 'https://example.com/a'],
    ['<https://example.com/a>', 'https://example.com/a'],
    ['HTTPS://EXAMPLE.COM', 'HTTPS://EXAMPLE.COM'],
    ['https://example.com/a!?*', 'https://example.com/a'],
  ])('%s', (text, address) => {
    expect(found(text)).toEqual([[address, address]]);
  });

  it('gives a bare www address a scheme, and an email address mailto', () => {
    expect(found('www.example.com/x, or ada@example.com.')).toEqual([
      ['www.example.com/x', 'http://www.example.com/x'],
      ['ada@example.com', 'mailto:ada@example.com'],
    ]);
  });

  it('finds every address, on every line', () => {
    expect(found('https://a.example/1\nhttps://b.example/2 https://c.example/3').map(([t]) => t))
      .toEqual(['https://a.example/1', 'https://b.example/2', 'https://c.example/3']);
  });

  it.each(['javascript:alert(1)', 'ftp://example.com', 'nothttps://example.com', 'https://', 'http://?', 'a@b', 'version 1.2.3', 'file:///etc/passwd', '@ada', ''])(
    'leaves %j alone', (text) => { expect(found(text)).toEqual([]); },
  );

  it('answers a long hostile message at once', () => {
    const started: number = performance.now();
    for (const unit of ['a', 'a.', 'a@', '(', 'https://', 'www.', ')']) findLinks(unit.repeat(200_000));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
