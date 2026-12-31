/** The boxes of what stands on the ground, in px: an icon's one place, a card's several. Pure. */
import type { CSSProperties } from 'react';
import { ICON_GAP, spanOn, spotOf, type Spot } from '@/lib/desktop/icon-grid';
import type { CardSize } from '@/lib/desktop/desk-cards';
import type { IconPlace } from '@/lib/desktop/window-types';
import type { GroundModel } from '../../ground-model';

type On = Pick<GroundModel, 'grid' | 'spans'>;
export interface Px { readonly w: number; readonly h: number }

/** From an icon's top to its name, and from a card's (IconNaming.tsx places the field by an icon's). */
const NAME_Y: number = 50;
const CARD_NAME_Y: number = 4;

export const slideTo = (at: Spot): string => `translate3d(${at.x}px, ${at.y}px, 0)`;
/** How many places `key` takes on this desktop. */
export const spanFor = (key: string, { grid, spans }: On): CardSize => { const size: CardSize | undefined = spans.get(key); return size === undefined ? { c: 1, r: 1 } : spanOn(size, grid); };
export const pxOf = (span: CardSize, { grid }: On): Px => ({ w: span.c * grid.w - ICON_GAP, h: span.r * grid.h - ICON_GAP });
export function boxAt({ key, cell }: IconPlace, on: On): CSSProperties {
  const { w, h }: Px = pxOf(spanFor(key, on), on);
  return { width: `${w}px`, height: `${h}px`, transform: slideTo(spotOf(cell, on.grid)) };
}
/** Where a name is written: over the name itself. */
export function nameSpot({ key, cell }: IconPlace, on: On): { readonly at: Spot; readonly wide: number } {
  const at: Spot = spotOf(cell, on.grid);
  return { at: on.spans.has(key) ? { x: at.x, y: at.y + CARD_NAME_Y - NAME_Y } : at, wide: pxOf(spanFor(key, on), on).w };
}
