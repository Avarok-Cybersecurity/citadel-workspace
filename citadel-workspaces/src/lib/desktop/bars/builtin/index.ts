/** Every bar's description: data only, for where a bar is chosen and for the model. A bar's parts and stylesheet load apart (components/desktop/bars). */
import type { BarId, BarSpec } from '../bar-spec';
import { BASELINE_BAR } from './baseline';
import { FILAMENT_BAR } from './filament';
import { SHELF_BAR } from './shelf';
import { ISLANDS_BAR } from './islands';
import { SILL_BAR } from './sill';

export const BUILT_IN_BARS: { readonly [K in BarId]: BarSpec } = { baseline: BASELINE_BAR, sill: SILL_BAR, islands: ISLANDS_BAR, filament: FILAMENT_BAR, shelf: SHELF_BAR };
