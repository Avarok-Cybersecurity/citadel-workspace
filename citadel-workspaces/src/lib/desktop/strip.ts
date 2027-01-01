/**
 * A person's desktops, side by side: which there are, in what order, and which one they are on. No
 * I/O and no DOM. A desktop started in a place has the place's own id, so the one kept for that
 * place before there were several is the same desktop; a private one has an id of its own, and a
 * `base`: the place whose installed apps its windows run with.
 *
 * It is one person's, on this device. What of it others may see is `share`, and people/ is what says it.
 */
/** Who besides the person sees anything of a desktop: nobody, or those who can open its place. `collaborate` is kept for a desktop others may also work on; it says no more than `read` today. */
export type ShareMode = 'off' | 'read' | 'collaborate';
export const SHARE_MODES: readonly ShareMode[] = ['off', 'read', 'collaborate'];

export interface StripDesk {
  readonly id: string;
  readonly name: string;
  /** The place it was started in; null for a private one. */
  readonly place: string | null;
  readonly base: string;
  /** Made by holding a window at the edge or by a key: it goes when it is left with nothing on it. */
  readonly temporary: boolean;
  /** Always `off` for a private one. */
  readonly share: ShareMode;
}

export interface Strip {
  readonly desks: readonly StripDesk[];
  /** null only while there is none. */
  readonly current: string | null;
  /** The page whose Desktop tab they were last seen from: opening another page's tab goes to that page's desktop. */
  readonly page: string | null;
  /** The number the next private desktop gets. */
  readonly next: number;
  /** The places where they chose not to be seen: a desktop closed and started there again is as they left it. */
  readonly unseen: readonly string[];
}

export type Beside = 'left' | 'right';
export const EMPTY_STRIP: Strip = { desks: [], current: null, page: null, next: 1, unseen: [] };
/** Places remembered as chosen Off; the oldest choice goes first. */
export const MAX_UNSEEN: number = 200;
/** More than a bar has markers for; past it a new desktop is refused and says so. */
export const MAX_STRIP: number = 20;

export const slotOf = (strip: Strip, id: string | null): number => strip.desks.findIndex((d: StripDesk): boolean => d.id === id);
export const deskOf = (strip: Strip, id: string | null): StripDesk | null => strip.desks[slotOf(strip, id)] ?? null;
export const currentDesk = (strip: Strip): StripDesk | null => deskOf(strip, strip.current);
export const isFull = (strip: Strip): boolean => strip.desks.length >= MAX_STRIP;

/** The place whose people may see which windows are open on it; null when nobody does. */
export const sharedPlace = (desk: StripDesk): string | null => (desk.share === 'off' ? null : desk.place);

/** `id` shared as asked; a private desktop has nobody to be shared with. */
export function sharedAs(strip: Strip, id: string, share: ShareMode): Strip {
  const desk: StripDesk | null = deskOf(strip, id);
  if (desk === null || desk.place === null || desk.share === share) return strip;
  const { place } = desk;
  const others: string[] = strip.unseen.filter((p: string): boolean => p !== place);
  return { ...strip, unseen: share === 'off' ? [...others, place].slice(-MAX_UNSEEN) : others, desks: strip.desks.map((d: StripDesk): StripDesk => (d.id === id ? { ...d, share } : d)) };
}

/** The desktop beside the one the person is on; null at an end. */
export function neighbour(strip: Strip, side: Beside): StripDesk | null {
  const at: number = slotOf(strip, strip.current);
  return at < 0 ? null : strip.desks[at + (side === 'left' ? -1 : 1)] ?? null;
}

const inserted = (strip: Strip, desk: StripDesk, at: number): Strip => ({ ...strip, desks: [...strip.desks.slice(0, at), desk, ...strip.desks.slice(at)] });

/** `strip` with the person on `id`; unchanged when there is no such desktop. */
export const gone = (strip: Strip, id: string): Strip => (strip.current === id || slotOf(strip, id) < 0 ? strip : { ...strip, current: id });

/** On the place's desktop, which is made beside the current one when there is none: one per place. A new one is seen by the place's people unless the person chose otherwise there; the desktop says so as it starts. */
export function entered(strip: Strip, place: { readonly id: string; readonly name: string }): Strip {
  if (slotOf(strip, place.id) >= 0) return gone(strip, place.id);
  if (isFull(strip)) return strip;
  return { ...inserted(strip, { id: place.id, name: place.name, place: place.id, base: place.id, temporary: false, share: strip.unseen.includes(place.id) ? 'off' : 'read' }, slotOf(strip, strip.current) + 1), current: place.id };
}

/** A new private desktop beside the current one, not gone to; the strip as it was when it is full or empty. */
export function added(strip: Strip, side: Beside, temporary: boolean): { readonly strip: Strip; readonly id: string | null } {
  const from: StripDesk | null = currentDesk(strip);
  if (from === null || isFull(strip)) return { strip, id: null };
  const id: string = `private:${strip.next}`;
  const desk: StripDesk = { id, name: `Desktop ${strip.next}`, place: null, base: from.base, temporary, share: 'off' };
  return { strip: { ...inserted(strip, desk, slotOf(strip, from.id) + (side === 'left' ? 0 : 1)), next: strip.next + 1 }, id };
}

/** Without `id`; the person on it is then on the one before it, or after when it was the first. */
export function without(strip: Strip, id: string): Strip {
  const at: number = slotOf(strip, id);
  if (at < 0) return strip;
  const desks: StripDesk[] = strip.desks.filter((d: StripDesk): boolean => d.id !== id);
  return { ...strip, desks, current: strip.current === id ? (desks[Math.max(0, at - 1)]?.id ?? null) : strip.current };
}

/** `desk` back where it was. */
export const restored = (strip: Strip, desk: StripDesk, at: number): Strip => (slotOf(strip, desk.id) >= 0 ? strip : inserted(strip, desk, Math.min(at, strip.desks.length)));

/** Something is on it now: it stays when left. */
export function settled(strip: Strip, id: string): Strip {
  const desk: StripDesk | null = deskOf(strip, id);
  return desk === null || !desk.temporary ? strip : { ...strip, desks: strip.desks.map((d: StripDesk): StripDesk => (d.id === id ? { ...d, temporary: false } : d)) };
}

/** The strip as `page`'s Desktop tab opens it: where it was left from the same page, else on that page's own desktop. */
export function openedFrom(strip: Strip, page: { readonly id: string; readonly name: string }): Strip {
  if (strip.page === page.id && currentDesk(strip) !== null) return strip;
  const on: Strip = entered(strip, page);
  if (on.current === page.id) return { ...on, page: page.id };
  // Full: the page's own desktop still opens, in place of the last one, whose memory stays on its place.
  const last: StripDesk = strip.desks[strip.desks.length - 1];
  return { ...entered(without(strip, last.id), page), page: page.id };
}
