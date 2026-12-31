/**
 * The icons and the background of a desktop's document: how an action changes them, and how they
 * are read back. A desktop kept before it had either has none, and a background this client does
 * not draw (a newer one's) is the look's own ground. Pure.
 */
import { cardFor } from './desk-cards';
import type { BackgroundId, DeskBackground, DeskState, IconPlace } from './window-types';

/** Places kept per desktop, of icons that are there and of ones that are away for now: a bound on the document. */
export const MAX_ICON_PLACES: number = 400;
/** What a background is called; the order they are offered in. */
export const BACKGROUNDS: readonly { readonly id: Exclude<BackgroundId, 'picture'>; readonly name: string }[] = [
  { id: 'bands', name: 'Bands' }, { id: 'slate', name: 'Slate' }, { id: 'contours', name: 'Contours' },
  { id: 'grid', name: 'Grid' }, { id: 'dawn', name: 'Dawn' }, { id: 'paper', name: 'Paper' },
];
const SHAPE: string = 'the icons kept for a desktop on this device are not in the shape this client writes';

export function placed(state: DeskState, places: readonly IconPlace[]): DeskState {
  if (places.length === 0) return state;
  const moved: ReadonlySet<string> = new Set(places.map((p: IconPlace): string => p.key));
  return { ...state, icons: [...places, ...state.icons.filter((p: IconPlace): boolean => !moved.has(p.key))].slice(0, MAX_ICON_PLACES) };
}

export function renamed(state: DeskState, from: string, to: string): DeskState {
  // A card's place goes with its file, when it has the name (desk-cards.ts): until then it stands where it is.
  if (from === to || cardFor(state, from) !== null || !state.icons.some((p: IconPlace): boolean => p.key === from)) return state;
  return { ...state, icons: state.icons.filter((p: IconPlace): boolean => p.key !== to).map((p: IconPlace): IconPlace => (p.key === from ? { ...p, key: to } : p)) };
}

const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isStep = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

export function readPlaces(raw: unknown): IconPlace[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(SHAPE);
  return raw.slice(0, MAX_ICON_PLACES).map((one: unknown): IconPlace => {
    if (!isObject(one) || typeof one.key !== 'string' || one.key === '' || !isObject(one.cell) || !isStep(one.cell.c) || !isStep(one.cell.r)) throw new Error(SHAPE);
    return { key: one.key, cell: { c: one.cell.c, r: one.cell.r } };
  });
}

export function readBackground(raw: unknown): DeskBackground | null {
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.calm !== 'boolean') throw new Error(SHAPE);
  if (raw.id === 'picture') return { id: 'picture', calm: raw.calm };
  const drawn: BackgroundId | undefined = BACKGROUNDS.find((b: { readonly id: BackgroundId }): boolean => b.id === raw.id)?.id;
  return drawn === undefined ? null : { id: drawn, calm: raw.calm };
}
