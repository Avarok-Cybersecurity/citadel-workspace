/** The strip as it is kept: a record from before there were several has none, and one that cannot be read is an error the store answers. */
import { EMPTY_STRIP, MAX_STRIP, type Strip, type StripDesk } from './strip';

const SHAPE: string = 'the order of the desktops kept on this device is not in the shape this client writes';
type Fields = Record<string, unknown>;
const text = (value: unknown): string => { if (typeof value !== 'string' || value === '') throw new Error(SHAPE); return value; };
const maybe = (value: unknown): string | null => (value === null ? null : text(value));

function readOne(raw: unknown): StripDesk {
  if (typeof raw !== 'object' || raw === null) throw new Error(SHAPE);
  const d: Fields = raw as Fields;
  if (typeof d.temporary !== 'boolean') throw new Error(SHAPE);
  return { id: text(d.id), name: text(d.name), place: maybe(d.place), base: text(d.base), temporary: d.temporary };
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
  return { desks, current, page: maybe(s.page), next: s.next };
}
