/**
 * The files standing on a desktop as cards, in place of their icons: what an app shows of a product
 * it said can be one (`widget` in its manifest). A card has no place of its own: it stands where its
 * icon would, so it keeps that corner when it becomes a card and when it goes back. Pure.
 */
import { fileKey } from './desk-files';
import type { DeskState, IconPlace, WindowApp, DeskWindow } from './window-types';

/** Places of the icon grid it covers, across and down. */
export interface CardSize { readonly c: number; readonly r: number }
export interface DeskCard {
  /** Its own for as long as it stands there, whatever its file is called. */
  readonly id: number;
  /** The icon it stands for: a file of this desktop's folder, or one kept elsewhere (`fileKey`, `keptAt`). */
  readonly key: string;
  readonly appId: string;
  readonly size: CardSize;
}
export type CardAction =
  | { readonly kind: 'card'; readonly key: string; readonly appId: string }
  | { readonly kind: 'uncard'; readonly key: string }
  | { readonly kind: 'size-card'; readonly key: string; readonly size: CardSize }
  /** A file is somewhere else, or called something else: what shows it goes with it. */
  | { readonly kind: 'file-moved'; readonly from: string; readonly to: string; readonly home: string | null };

/** What a card is made as, and the least and most it can be. */
export const CARD_SIZE: CardSize = { c: 3, r: 2 };
const LEAST: CardSize = { c: 2, r: 2 };
const MOST: CardSize = { c: 8, r: 6 };
/** Each is a running app. */
export const MAX_CARDS: number = 8;
const ELSEWHERE: string = 'at:';

export const cardsOf = (desk: DeskState): readonly DeskCard[] => desk.cards ?? [];
export const cardFor = (desk: DeskState, key: string): DeskCard | null => cardsOf(desk).find((c: DeskCard): boolean => c.key === key) ?? null;

/** The key of the file at `path` on a desktop whose folder is `home`. */
export const keptAt = (path: string, home: string | null): string => {
  const slash: number = path.lastIndexOf('/');
  return home !== null && path.slice(0, slash) === home ? fileKey(path.slice(slash + 1)) : `${ELSEWHERE}${path}`;
};
/** Where a card's file is when it is kept elsewhere; null for one of the desktop's own. */
export const pathElsewhere = (key: string): string | null => (key.startsWith(ELSEWHERE) ? key.slice(ELSEWHERE.length) : null);

/** What a card's file is called. */
export const nameOfCard = (key: string): string => { const path: string = pathElsewhere(key) ?? key.slice(fileKey('').length); return path.slice(path.lastIndexOf('/') + 1); };

const within = (n: number, least: number, most: number): number => Math.max(least, Math.min(most, Math.round(n)));
export const cardSize = (wanted: CardSize): CardSize => ({ c: within(wanted.c, LEAST.c, MOST.c), r: within(wanted.r, LEAST.r, MOST.r) });

function moved(state: DeskState, from: string, to: string, home: string | null): DeskState {
  const [was, now]: readonly [string, string] = [keptAt(from, home), keptAt(to, home)];
  const cards: readonly DeskCard[] = cardsOf(state);
  const has: boolean = cards.some((c: DeskCard): boolean => c.key === was);
  const windows: readonly DeskWindow[] = state.windows.some((w: DeskWindow): boolean => w.app.kind === 'app' && w.app.file === from)
    ? state.windows.map((w: DeskWindow): DeskWindow => (w.app.kind === 'app' && w.app.file === from ? { ...w, app: { ...w.app, file: to } } : w))
    : state.windows;
  if (!has) return windows === state.windows ? state : { ...state, windows };
  return {
    ...state, windows,
    cards: cards.filter((c: DeskCard): boolean => c.key !== now).map((c: DeskCard): DeskCard => (c.key === was ? { ...c, key: now } : c)),
    icons: state.icons.filter((p: IconPlace): boolean => p.key !== now).map((p: IconPlace): IconPlace => (p.key === was ? { ...p, key: now } : p)),
  };
}

export function cardsReducer(state: DeskState, action: CardAction): DeskState {
  const cards: readonly DeskCard[] = cardsOf(state);
  switch (action.kind) {
    case 'card':
      if (cards.length >= MAX_CARDS || cardFor(state, action.key) !== null) return state;
      return { ...state, nextId: state.nextId + 1, cards: [...cards, { id: state.nextId, key: action.key, appId: action.appId, size: CARD_SIZE }] };
    case 'uncard':
      return cardFor(state, action.key) === null ? state : { ...state, cards: cards.filter((c: DeskCard): boolean => c.key !== action.key) };
    case 'size-card': {
      const size: CardSize = cardSize(action.size);
      const card: DeskCard | null = cardFor(state, action.key);
      return card === null || (card.size.c === size.c && card.size.r === size.r) ? state : { ...state, cards: cards.map((c: DeskCard): DeskCard => (c === card ? { ...c, size } : c)) };
    }
    case 'file-moved':
      return moved(state, action.from, action.to, action.home);
  }
}

/** The app of a window, without the file it is on: what is remembered of an app that was opened. */
export const withoutFile = (app: WindowApp): WindowApp => (app.kind === 'app' && app.file !== undefined ? { kind: 'app', appId: app.appId } : app);

const SHAPE: string = 'the cards kept for a desktop on this device are not in the shape this client writes';
const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/** A desktop kept before it had cards has none. Their numbers are the desktop's own, below its next. */
export function readCards(raw: unknown, nextId: number): readonly DeskCard[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error(SHAPE);
  const read: DeskCard[] = raw.slice(0, MAX_CARDS).map((one: unknown): DeskCard => {
    if (!isObject(one) || typeof one.id !== 'number' || one.id >= nextId || typeof one.key !== 'string' || one.key === '' || typeof one.appId !== 'string' || one.appId === ''
      || !isObject(one.size) || typeof one.size.c !== 'number' || typeof one.size.r !== 'number' || !Number.isFinite(one.size.c + one.size.r)) throw new Error(SHAPE);
    return { id: one.id, key: one.key, appId: one.appId, size: cardSize({ c: one.size.c, r: one.size.r }) };
  });
  if (new Set(read.map((c: DeskCard): string => c.key)).size !== read.length) throw new Error(SHAPE);
  return read;
}
