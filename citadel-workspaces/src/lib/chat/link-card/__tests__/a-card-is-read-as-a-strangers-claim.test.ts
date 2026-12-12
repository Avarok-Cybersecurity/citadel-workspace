/**
 * A card arrives from a peer, whose client may be anyone's. What is shown of it is bounded here:
 * nothing for a link the message does not carry, the domain from the link and not the card, no
 * characters that reorder the line, and no picture whose header would cost memory to draw.
 */
import { describe, expect, it } from 'vitest';
import { addressToPreview, cardOfMessage, previewAddress, readLinkCard, wireCard, type LinkCard, type PlacedCard } from '../link-card';
import { jpegSize } from '../jpeg-size';
import { ADDRESS, JPEG, wire } from './doubles';

/** The fixture's own bytes, its header saying another size. */
function claiming(width: number, height: number): string {
  const bytes: number[] = [...atob(JPEG)].map((c: string): number => c.charCodeAt(0));
  const frame: number = bytes.findIndex((b: number, i: number): boolean => b === 0xff && bytes[i + 1] === 0xc0);
  bytes.splice(frame + 5, 4, height >> 8, height & 255, width >> 8, width & 255);
  return btoa(String.fromCharCode(...bytes));
}

describe('which link gets a card', () => {
  it.each([
    ['see https://example.com/a#part now', ADDRESS],
    ['http://example.com/a', ADDRESS],
    ['www.example.com/a', 'https://www.example.com/a'],
    ['ada@example.com then https://example.com/a', ADDRESS],
    ['http://localhost/x https://example.com/a', ADDRESS],
    [`${window.location.origin}/workspace`, null],
    ['no link', null],
  ])('%s', (text: string, address: string | null) => {
    expect(addressToPreview(text)).toBe(address);
  });

  it('never an address with a name and password in it', () => {
    expect(previewAddress('https://me:secret@example.com/')).toBeNull();
  });
});

describe('a message shows its card', () => {
  it('with the link it belongs to, and that link\'s own domain', () => {
    const placed: PlacedCard | null = cardOfMessage('look: http://www.example.com/a#x', wire({ url: 'https://www.example.com/a' }));
    expect(placed).toMatchObject({ href: 'http://www.example.com/a#x', domain: 'example.com', card: { title: 'A page', siteName: 'Example' } });
  });

  it.each([
    ['of a page the message does not name', 'https://evil.example/login'],
    ['once an edit has taken the link away', 'never mind'],
  ])('not %s', (_when: string, content: string) => {
    expect(cardOfMessage(content, wire())).toBeNull();
  });

  it.each([undefined, null, 'x', 7, {}, { url: 3, title: 'A' }, { url: ADDRESS }, { url: ADDRESS, title: ' \u202e ' }])('not from %j', (carried: unknown) => {
    expect(cardOfMessage(ADDRESS, carried)).toBeNull();
  });

  it.each(['bank.com', 'https://bank.com', 'example.com'])('without the site name %s, which would pass for the domain or repeats it', (site_name: string) => {
    expect(cardOfMessage(ADDRESS, wire({ site_name }))?.card.siteName).toBeNull();
  });
});

describe('what a card says', () => {
  it('is one line, without characters that reorder it, and no longer than a title', () => {
    expect(readLinkCard(wire({ title: 'a\n\u202eb\u200b\tc' }))?.title).toBe('a b c');
    expect([...(readLinkCard(wire({ title: '\u{1F600}'.repeat(5000) }))?.title ?? '')]).toHaveLength(200);
  });

  it('is sized by its picture\'s own header, whatever it was said to be', () => {
    expect(readLinkCard(wire({ image: { jpeg_base64: JPEG, width: 9, height: 9 } }))?.picture).toMatchObject({ width: 300, height: 150 });
  });

  it.each([
    ['claims more pixels than a card has', claiming(60_000, 60_000)],
    ['claims none', claiming(0, 10)],
    ['is not a JPEG', btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['ends before its frame', btoa(atob(JPEG).slice(0, 20))],
    ['is not base64', '"><script>'],
    ['is half a base64 group', 'A'],
    ['is larger than the agent makes', JPEG + 'A'.repeat(50_000)],
  ])('has no picture when it %s', (_why: string, jpeg_base64: string) => {
    expect(readLinkCard(wire({ image: { jpeg_base64, width: 300, height: 150 } }))).toMatchObject({ title: 'A page', picture: null });
  });

  it('goes back to the agent as it came', () => {
    expect(wireCard(readLinkCard(wire()) as LinkCard)).toEqual(wire());
    expect(Object.keys(wireCard(readLinkCard({ url: ADDRESS, title: 'A' }) as LinkCard))).toEqual(['url', 'title']);
  });
});

it('measures a JPEG', () => {
  expect(jpegSize(JPEG)).toEqual({ width: 300, height: 150 });
});
