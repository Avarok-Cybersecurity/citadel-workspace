/**
 * How long until the installed agent's lease over this browser's store lapses, read by a standby.
 * Loaded by open-agent-client.ts only when the in-page agent is refused for a held lease.
 */
import { leaseLapsesInMs, writerLease, type InPageAgent, type StandbyAgent, type WriterLease } from 'citadel-internal-service-wasm-client';
import type { Clock } from './installed-agent-handover';

export async function installedLeaseLapsesInMs(inPage: InPageAgent, clock: Clock): Promise<number> {
  const standby: StandbyAgent = await inPage.startStandby();
  try {
    const lease: WriterLease | null = await writerLease(standby);
    return leaseLapsesInMs(lease, clock.now());
  } finally {
    standby.close('the lease was read');
  }
}

