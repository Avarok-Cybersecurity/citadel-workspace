/** The strip as it is kept: a record from before there were several has none, and one that cannot be read is an error the store answers. */
import { EMPTY_STRIP, MAX_STRIP, MAX_UNSEEN, SHARE_MODES, type ShareMode, type Strip, type StripDesk } from './strip';

const SHAPE: string = 'the order of the desktops kept on this device is not in the shape this client writes';
type Fields = Record<string, unknown>;
const text = (value: unknown): string => { if (typeof value !== 'string' || value === '') throw new Error(SHAPE); return value; };
const maybe = (value: unknown): string | null => (value === null ? null : text(value));

/** One kept before desktops could be shared was the person's alone, and said so: it stays that. */
function readShare(value: unknown, place: string | null): ShareMode {
  if (value === undefined) return 'off';
  const share: ShareMode | undefined = SHARE_MODES.find((m: ShareMode): boolean => m === value);
  if (share === undefined || (place === null && share !== 'off')) throw new Error(SHAPE);
  return share;
}

/** Absent from a record kept before there was a choice. */
function readUnseen(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_UNSEEN) throw new Error(SHAPE);
  return value.map(text);
}

function readOne(raw: unknown): StripDesk {
  if (typeof raw !== 'object' || raw === null) throw new Error(SHAPE);
  const d: Fields = raw as Fields;
  if (typeof d.temporary !== 'boolean') throw new Error(SHAPE);
  const place: string | null = maybe(d.place);
  return { id: text(d.id), name: text(d.name), place, base: text(d.base), temporary: d.temporary, share: readShare(d.share, place) };
}

export function readStrip(raw: unknown): Strip {
  if (raw === undefined) return EMPTY_STRIP;
  if (typeof raw !== 'object' || raw === null) throw new Error(SHAPE);
  const s: Fields = raw as Fields;
  if (!Array.isArray(s.desks) || s.desks.length > MAX_STRIP || typeof s.next !== 'number' || !Number.isSafeInteger(s.next)) throw new Error(SHAPE);
  const desks: StripDesk[] = s.desks.map(readOne);
  const ids: Set<string> = new Set(desks.map((d: StripDesk): string => d.id));
  const current: string | null = maybe(s.current);
  if (ids.size !== desks.length || (current === null ? desks.length > 0 : !ids.has(current))) throw new Error(SHAPE);
  return { desks, current, page: maybe(s.page), next: s.next, unseen: readUnseen(s.unseen) };
}
