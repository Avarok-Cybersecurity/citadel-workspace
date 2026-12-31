/**
 * The desktops side by side, as the shell and a look's bars are handed them: which there are, what
 * is drawn of each, and what can be asked for. What is on them is lib/desktop's (desks.ts).
 */
import type { ReactNode } from 'react';
import type { DesksAction, DrawnWindow, WindowAt } from '@/lib/desktop/desks';
import type { Beside } from '@/lib/desktop/strip';
import type { DeskAction, DeskWindow, Rect, WindowMode } from '@/lib/desktop/window-types';

export interface StripPlace { readonly id: string; readonly name: string; readonly temporary: boolean; readonly place: string | null; /** Others may see which apps are open on it. */ readonly shared: boolean }

export interface StripShell {
  readonly desks: readonly StripPlace[];
  readonly current: string;
  /** No more can be made. */
  readonly full: boolean;
  /** The desktops drawn: the ones been on since the page opened, and a neighbour about to be. */
  readonly drawn: ReadonlySet<string>;
  readonly windows: readonly DrawnWindow[];
  /** A desktop's own ground: its icons and what is behind them. */
  readonly ground: (desk: string) => ReactNode;
  readonly dispatchOn: (desk: string) => (action: DeskAction) => void;
  readonly act: (action: DesksAction) => void;
  /** The neighbours are about to be seen. */
  readonly near: () => void;
  readonly front: WindowAt | null;
  /** Puts a window on a desktop or in a place, and offers to take it back. */
  readonly carry: (window: WindowAt, to: string, where: { readonly rect: Rect; readonly mode: WindowMode }) => void;
}
/** What the organisation overlay is to the bars: whether it is open, and the way in and out. */
export interface OrgSwitch { readonly open: boolean; readonly set: (open: boolean) => void }

export const slotIn = (strip: StripShell, id: string): number => strip.desks.findIndex((d: StripPlace): boolean => d.id === id);
export const currentIn = (strip: StripShell): StripPlace | null => strip.desks[slotIn(strip, strip.current)] ?? null;
export const besideIn = (strip: StripShell, side: Beside): StripPlace | null => strip.desks[slotIn(strip, strip.current) + (side === 'left' ? -1 : 1)] ?? null;
export type { DeskWindow };
