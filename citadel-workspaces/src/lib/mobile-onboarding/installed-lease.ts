/**
 * The writer lease over this browser's agent store, read by a standby: how long until the
 * installed agent's lapses (open-agent-client.ts, on a held-lease refusal), and who holds it
 * (installed-agent-evidence.ts, before the in-page agent would start unasked). Loaded only on
 * those rare paths, off the landing path.
 */
import { leaseLapsesInMs, writerLease, type InPageAgent, type StandbyAgent, type WriterLease } from 'citadel-internal-service-wasm-client';
import type { Clock } from './installed-agent-writer';
import type { LastStoreWriter } from './installed-agent-evidence';

async function readLease(inPage: InPageAgent): Promise<WriterLease | null> {
  const standby: StandbyAgent = await inPage.startStandby();
  try {
    return await writerLease(standby);
  } finally {
    standby.close('the lease was read');
  }
}

export async function installedLeaseLapsesInMs(inPage: InPageAgent, clock: Clock): Promise<number> {
  return leaseLapsesInMs(await readLease(inPage), clock.now());
}

/** Who last wrote this browser's store; `none` when it was never used, without starting a standby. */
export async function leaseHolderOf(inPage: InPageAgent): Promise<LastStoreWriter> {
  if (!await inPage.everUsed()) return 'none';
  const lease: WriterLease | null = await readLease(inPage);
  if (lease === null) return 'none';
  return lease.holder === 'InstalledAgent' ? 'installed-agent' : 'in-page-agent';
}
