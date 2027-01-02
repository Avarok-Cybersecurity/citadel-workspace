/**
 * The start bar an account chose, as it is kept on this device: in a record of its own, beside
 * the desktops' (desk-store.ts), which a client from before there were bars never reads or
 * writes, and so can never lose. What is kept is the bar's id as it was chosen, whatever this
 * client thinks of it: an id from a newer client draws the first bar here and stays kept until
 * the person chooses again. Pure.
 */
import { FIRST_BAR, isBarId, type BarId } from './bar-spec';

export const KEPT_BAR_VERSION = 1 as const;
const MAX_ID: number = 40;
/** The id chosen; null for an account that never chose, and for a record this client cannot read. */
export type KeptBar = string | null;

export function readKeptBar(value: unknown): KeptBar {
  if (typeof value !== 'object' || value === null) return null;
  const { store_version: version, bar } = value as { readonly store_version?: unknown; readonly bar?: unknown };
  if (typeof version !== 'number' || version < KEPT_BAR_VERSION) return null;
  return typeof bar === 'string' && /^[a-z][a-z0-9-]*$/.test(bar) && bar.length <= MAX_ID ? bar : null;
}

export const keptBarRecord = (bar: BarId): unknown => ({ store_version: KEPT_BAR_VERSION, bar });

/** The bar a kept choice draws here. */
export const barOf = (kept: KeptBar): BarId => (kept !== null && isBarId(kept) ? kept : FIRST_BAR);
