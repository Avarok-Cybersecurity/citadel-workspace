/**
 * Where a group of a one-row toolbar is drawn (RibbonOverflowToolbar): in the row, its first
 * `count` controls, or in More, the rest. Null outside such a toolbar (a phone's wrapping
 * toolbar, a folded group's popover): there a group draws all of its controls.
 */
import { createContext, useContext } from 'react';

export interface OverflowSlice {
  readonly place: 'row' | 'more';
  /** The group's index in its toolbar. */
  readonly index: number;
  /** How many of its leading controls are in the row. */
  readonly count: number;
}

export const OverflowSliceContext: React.Context<OverflowSlice | null> = createContext<OverflowSlice | null>(null);

export function useOverflowSlice(): OverflowSlice | null {
  return useContext(OverflowSliceContext);
}
