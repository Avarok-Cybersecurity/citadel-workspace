/**
 * A link card: a linked page's title and picture, read by the SENDER's agent and carried inside
 * the encrypted message, so whoever receives it never contacts the site (and is never seen by it).
 *
 * Everything on a card is the sender's claim, and the sender is a peer. So a card is read here as
 * hostile input, whatever it was sent by; it is shown only for a link the message itself carries;
 * and the domain shown comes from that link, never from the card.
 */
import { findLinks } from '@/lib/chat/links/find-links';
import { jpegSize, type PixelSize } from './jpeg-size';

export interface LinkCardPicture extends PixelSize {
  readonly jpegBase64: string;
}

export interface LinkCard {
  /** The link it is of, as `previewAddress` writes it. */
  readonly url: string;
  readonly title: string | null;
  readonly siteName: string | null;
  readonly picture: LinkCardPicture | null;
}

/** A card with the link it belongs to: where it goes, and whose domain it names. */
export interface PlacedCard {
  readonly card: LinkCard;
  readonly href: string;
  readonly domain: string;
}

const MAX_URL: number = 2048;
const MAX_TITLE: number = 200;
const MAX_SITE_NAME: number = 80;
/** The agent makes at most 32 KB of base64; more is not its work. */
const MAX_PICTURE_BASE64: number = 48_000;
const MAX_PICTURE_SIDE: number = 1200;
const BASE64: RegExp = /^[A-Za-z0-9+/]+={0,2}$/;
/** Characters that show nothing themselves but reorder or hide what is around them. */
const UNSEEN: RegExp = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;

const domainOf = (href: string): string => new URL(href).hostname.replace(/^www\./, '');

/**
 * The address a link's card is asked for at and known by: https (the agent asks for nothing
 * else), without its fragment. Null for what has no card: an email address, this app's own pages,
 * and names that are not a public site's.
 */
export function previewAddress(href: string): string | null {
  const url: URL = new URL(href);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.host === window.location.host || !url.hostname.includes('.') || url.username !== '' || url.password !== '') return null;
  url.protocol = 'https:';
  url.hash = '';
  return url.href.length <= MAX_URL ? url.href : null;
}

/** The link in `text` a card would be of: the first that can have one. */
export function addressToPreview(text: string): string | null {
  for (const { href } of findLinks(text)) {
    const address: string | null = previewAddress(href);
    if (address !== null) return address;
  }
  return null;
}

function line(value: unknown, most: number): string | null {
  if (typeof value !== 'string') return null;
  const shown: string = value.slice(0, most * 4).replace(/\s+/g, ' ').replace(UNSEEN, '').replace(/ {2,}/g, ' ').trim();
  return shown === '' ? null : [...shown].slice(0, most).join('');
}

/** The picture, if it is a JPEG of a sane size; measured from the file, not from what it was said to be. */
function pictureIn(value: unknown): LinkCardPicture | null {
  if (typeof value !== 'object' || value === null) return null;
  const { jpeg_base64: jpeg }: { jpeg_base64?: unknown } = value;
  if (typeof jpeg !== 'string' || jpeg.length > MAX_PICTURE_BASE64 || !BASE64.test(jpeg)) return null;
  const size: PixelSize | null = jpegSize(jpeg);
  if (size === null || Math.min(size.width, size.height) < 1 || Math.max(size.width, size.height) > MAX_PICTURE_SIDE) return null;
  return { jpegBase64: jpeg, ...size };
}

/** A card as the agent or a stored message carries it, read field by field; null if it says nothing. */
export function readLinkCard(value: unknown): LinkCard | null {
  if (typeof value !== 'object' || value === null) return null;
  const wire: { url?: unknown; title?: unknown; site_name?: unknown; image?: unknown } = value;
  if (typeof wire.url !== 'string' || wire.url.length > MAX_URL) return null;
  const title: string | null = line(wire.title, MAX_TITLE);
  const picture: LinkCardPicture | null = pictureIn(wire.image);
  if (title === null && picture === null) return null;
  return { url: wire.url, title, siteName: line(wire.site_name, MAX_SITE_NAME), picture };
}

export interface CardOnTheWire {
  url: string;
  title?: string;
  site_name?: string;
  image?: PixelSize & { jpeg_base64: string };
}

/** The card as the agent's `ConversationSend.link_preview` takes it: what it lacks is left out. */
export function wireCard({ url, title, siteName, picture }: LinkCard): CardOnTheWire {
  return {
    url,
    ...(title === null ? {} : { title }),
    ...(siteName === null ? {} : { site_name: siteName }),
    ...(picture === null ? {} : { image: { jpeg_base64: picture.jpegBase64, width: picture.width, height: picture.height } }),
  };
}

/** A site name that reads as an address, and not as this link's own, would pass for the domain. */
function honestName(siteName: string | null, domain: string): string | null {
  if (siteName === null || siteName.toLowerCase() === domain) return null;
  return /^\S+\.\S+$/.test(siteName) || siteName.includes('://') ? null : siteName;
}

export function placeCard(card: LinkCard, href: string): PlacedCard {
  const domain: string = domainOf(href);
  return { card: { ...card, siteName: honestName(card.siteName, domain) }, href, domain };
}

/**
 * What a message shows of the card it carries: nothing unless its text still holds the link, so a
 * card cannot be of a page the message does not name, and goes when an edit takes the link away.
 */
export function cardOfMessage(content: string, carried: unknown): PlacedCard | null {
  const card: LinkCard | null = readLinkCard(carried);
  if (card === null) return null;
  const link: string | undefined = findLinks(content).map((l) => l.href).find((href: string): boolean => previewAddress(href) === card.url);
  return link === undefined ? null : placeCard(card, link);
}
