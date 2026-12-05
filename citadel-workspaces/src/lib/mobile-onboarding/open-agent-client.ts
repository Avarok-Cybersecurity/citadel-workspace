/**
 * Opening the page's client on the chosen transport, and what to do when the in-page agent is
 * refused because the installed agent holds the writer lease (citadel-internal-service
 * docs/AGENT-HANDOVER.md): ask loopback again, and if the installed agent is gone, wait until its
 * lease lapses before the in-page agent starts as the writer.
 *
 * Pure over its steps (SBIO); resolve-agent-transport.ts and initialization.ts hand in the page's.
 */
import { AgentLeaseHeldError, leaseLapsesInMs, writerLease, type InPageAgent, type StandbyAgent, type WriterLease } from 'citadel-internal-service-wasm-client';
import type { Clock } from './installed-agent-handover';
import type { LoopbackProbe } from './transport-choice';

/** Lease refusals in a row before the page gives up: a live agent that loopback cannot reach. */
export const LEASE_HELD_ATTEMPTS: number = 3;

export interface OpenAgentClientSteps<C> {
  /** Chooses a transport and builds a client on it (unopened). */
  choose(): Promise<{ readonly client: C; readonly mode: 'loopback' | 'worker' }>;
  open(client: C): Promise<void>;
  probe(): Promise<LoopbackProbe>;
  /** The in-page agent, for a standby that reads the lease. */
  inPage(): Promise<InPageAgent>;
  readonly clock: Clock;
}

export function isLeaseHeld(error: unknown): boolean {
  // By name as well: the refusal can cross the WASM client, which keeps the name, not the class.
  return error instanceof AgentLeaseHeldError || (error instanceof Error && error.name === 'AgentLeaseHeldError');
}

/** How long until the installed agent's lease over this browser's store lapses, read by a standby. */
async function installedLeaseLapsesInMs(inPage: InPageAgent, clock: Clock): Promise<number> {
  const standby: StandbyAgent = await inPage.startStandby();
  try {
    const lease: WriterLease | null = await writerLease(standby);
    return leaseLapsesInMs(lease, clock.now());
  } finally {
    standby.close('the lease was read');
  }
}

export async function openAgentClient<C>(steps: OpenAgentClientSteps<C>): Promise<{ client: C; mode: 'loopback' | 'worker' }> {
  for (let refusals: number = 0; ; refusals += 1) {
    const chosen: { readonly client: C; readonly mode: 'loopback' | 'worker' } = await steps.choose();
    try {
      await steps.open(chosen.client);
      return { client: chosen.client, mode: chosen.mode };
    } catch (error: unknown) {
      if (!isLeaseHeld(error) || refusals + 1 >= LEASE_HELD_ATTEMPTS) throw error;
      // The installed agent is the writer: reach it if it answers (the next choice probes too).
      if (await steps.probe() === 'answers') continue;
      await steps.clock.sleep(await installedLeaseLapsesInMs(await steps.inPage(), steps.clock));
    }
  }
}
