/** The view of the organisation: how large it is drawn and where, what is under a point, and where a card stands. Pure. */
import type { OrgBox, OrgLayout } from './org-layout';
import { boundsOf } from './org-layout';
import type { Area, Rect } from './window-types';

export interface OrgView { readonly x: number; readonly y: number; readonly k: number }
export const MIN_K: number = 0.2;
export const MAX_K: number = 2;
export const ZOOM_STEP: number = 1.3;
/** Under this only the workspace and what is directly in it keep their names. */
export const FAR_K: number = 0.42;
/** The bar with the search stands over the top of it. */
export const HEAD: number = 64;
/** On a phone it has two rows. */
const PHONE_HEAD: number = 108;

const within = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

/** `k` times as large about the point (x, y) of the screen. */
export function zoomed(view: OrgView, by: number, x: number, y: number): OrgView {
  const k: number = within(view.k * by, MIN_K, MAX_K);
  return { k, x: x - ((x - view.x) / view.k) * k, y: y - ((y - view.y) / view.k) * k };
}

/** Some of it always stays in sight. */
export function bounded(view: OrgView, layout: OrgLayout, area: Area): OrgView {
  const keep: number = 120;
  return { k: view.k, x: within(view.x, keep - layout.w * view.k, area.w - keep), y: within(view.y, keep - layout.h * view.k, area.h - keep) };
}

/** A card's width and its margins: kept free at the side while everything is shown, so a card has somewhere to stand that hides nothing. */
export const CARD_W: number = 304;
const CARD_ROOM: number = CARD_W + 24;

export function wholeView(layout: OrgLayout, area: Area): OrgView {
  const fit = (w: number): number => within(Math.min(w / layout.w, (area.h - HEAD) / layout.h), MIN_K, 1);
  const w: number = fit(area.w - CARD_ROOM) >= 0.5 ? area.w - CARD_ROOM : area.w;
  const k: number = fit(w);
  return { k, x: (w - layout.w * k) / 2, y: HEAD + Math.max(0, (area.h - HEAD - layout.h * k) / 2) };
}

export function centredOn(box: OrgBox, k: number, area: Area): OrgView {
  return { k, x: area.w / 2 - (box.disc.x + box.disc.w / 2) * k, y: HEAD + (area.h - HEAD) / 3 - (box.disc.y + box.disc.h / 2) * k };
}

/** All of it when that is readable, otherwise at 80 % on where the person is; a phone starts at its top, at full size. */
export function firstView(layout: OrgLayout, here: string, area: Area, phone: boolean): OrgView {
  if (phone) return { x: 0, y: PHONE_HEAD, k: 1 };
  const whole: OrgView = wholeView(layout, area);
  const box: OrgBox | undefined = layout.boxes.get(here);
  return whole.k >= 0.5 || box === undefined ? whole : centredOn(box, 0.8, area);
}

/** The same view, moved just enough for `box` to be in sight. */
export function showing(view: OrgView, box: OrgBox, area: Area): OrgView {
  const r: Rect = onScreen(boundsOf(box), view);
  const dx: number = r.x < 16 ? 16 - r.x : r.x + r.w > area.w - 16 ? area.w - 16 - r.x - r.w : 0;
  const dy: number = r.y < HEAD + 8 ? HEAD + 8 - r.y : r.y + r.h > area.h - 24 ? area.h - 24 - r.y - r.h : 0;
  return dx === 0 && dy === 0 ? view : { ...view, x: view.x + dx, y: view.y + dy };
}

export const onScreen = (r: Rect, view: OrgView): Rect => ({ x: r.x * view.k + view.x, y: r.y * view.k + view.y, w: r.w * view.k, h: r.h * view.k });

/** The place whose circle or name is under a point of the screen. */
export function placeAt(layout: OrgLayout, view: OrgView, x: number, y: number): string | null {
  const [wx, wy]: readonly [number, number] = [(x - view.x) / view.k, (y - view.y) / view.k];
  for (const box of layout.boxes.values()) { const b: Rect = boundsOf(box); if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) return box.id; }
  return null;
}

const overlap = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const GAP: number = 12;

/**
 * Where a card about `id` stands: beside its place or against an edge of the room, wherever it covers
 * none of the other places and names in sight; the least covered when there is no such spot. The nearest wins.
 */
export function cardAt(layout: OrgLayout, view: OrgView, id: string, card: { readonly w: number; readonly h: number }, area: Area): { readonly x: number; readonly y: number; readonly covers: number } {
  const box: OrgBox | undefined = layout.boxes.get(id);
  if (box === undefined) return { x: GAP, y: HEAD, covers: 0 };
  const own: Rect = onScreen(boundsOf(box), view);
  const others: Rect[] = [...layout.boxes.values()].map((b: OrgBox): Rect => onScreen(boundsOf(b), view));
  const inX = (x: number): number => within(x, GAP, area.w - card.w - GAP);
  const inY = (y: number): number => within(y, HEAD, Math.max(HEAD, area.h - card.h - GAP));
  const beside: number[] = [own.x + own.w + GAP, own.x - card.w - GAP, own.x + own.w / 2 - card.w / 2, GAP, area.w - card.w - GAP];
  const down: number[] = [own.y - 8, own.y + own.h + GAP, own.y - card.h - GAP, HEAD, area.h - card.h - GAP, area.h - card.h - 72];
  // Beside every name's end is a spot too: the gaps between columns.
  const ends: number[] = others.flatMap((r: Rect): number[] => [r.x + r.w + GAP, r.x - card.w - GAP]).filter((x: number): boolean => x >= GAP && x <= area.w - card.w - GAP);
  let best: { x: number; y: number; covers: number; far: number } | null = null;
  for (const x of new Set([...beside, ...ends].map((v: number): number => Math.round(inX(v))))) for (const y of new Set(down.map((v: number): number => Math.round(inY(v))))) {
    const spot: Rect = { x, y, ...card };
    const covers: number = others.reduce((sum: number, r: Rect): number => sum + overlap(spot, r), 0);
    const far: number = Math.hypot(x + card.w / 2 - own.x - own.w / 2, y + card.h / 2 - own.y - own.h / 2);
    if (best === null || covers < best.covers - 1 || (covers <= best.covers + 1 && far < best.far)) best = { x, y, covers, far };
  }
  return best ?? { x: GAP, y: HEAD, covers: 0 };
}
