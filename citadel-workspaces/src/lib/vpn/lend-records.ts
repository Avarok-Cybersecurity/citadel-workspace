/** The days and the size a lender keeps connection records for, as typed. Pure. */
import type { VpnLendRecords } from 'citadel-internal-service-wasm-client';

export interface RecordsDraft { days: string; mostMb: string }
export type RecordsCheck = { ok: true; kept: Pick<VpnLendRecords, 'days' | 'most_mb'> } | { ok: false; field: keyof RecordsDraft };

/** What the agent takes (kernel/vpn/lend/rules.rs, `check`); it refuses the rest too. */
const MOST_DAYS: number = 365;
const MOST_MB: number = 0xffff_ffff;

export const recordsDraft = (held: VpnLendRecords): RecordsDraft => ({ days: String(held.days), mostMb: String(held.most_mb) });

function whole(text: string, most: number): number | null {
  const value: number = Number(text);
  return text.trim() !== '' && Number.isInteger(value) && value >= 1 && value <= most ? value : null;
}

export function checkRecords(draft: RecordsDraft): RecordsCheck {
  const days: number | null = whole(draft.days, MOST_DAYS);
  if (days === null) return { ok: false, field: 'days' };
  const most_mb: number | null = whole(draft.mostMb, MOST_MB);
  return most_mb === null ? { ok: false, field: 'mostMb' } : { ok: true, kept: { days, most_mb } };
}
