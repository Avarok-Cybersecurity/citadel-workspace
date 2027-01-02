/** Every bar's description: data only, for where a bar is chosen and for the model. A bar's parts and stylesheet load apart (components/desktop/bars). */
import type { BarId, BarSpec } from '../bar-spec';
import { BASELINE_BAR } from './baseline';

export const BUILT_IN_BARS: { readonly [K in BarId]: BarSpec } = { baseline: BASELINE_BAR };
