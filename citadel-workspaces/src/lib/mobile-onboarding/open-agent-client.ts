/**
 * Opening the page's client on the chosen transport, and what to do when the in-page agent is
 * refused because the installed agent holds the writer lease (citadel-internal-service
 * docs/AGENT-HANDOVER.md): ask loopback again, and if the installed agent is gone, wait until its
 * lease lapses before the in-page agent starts as the writer. A client that opens on the installed
 * agent first gives back what the browser's agent did meanwhile (return-to-installed-agent.ts).
 *
 * Pure over its steps (SBIO); resolve-agent-transport.ts and initialization.ts hand in the page's.
 */
import { AgentLeaseHeldError } from 'citadel-internal-service-wasm-client/agent-errors';
import type { InPageAgent } from 'citadel-internal-service-wasm-client';
import type { Clock } from './installed-agent-writer';
import type { LoopbackProbe } from './transport-choice';

/** Lease refusals in a row before the page gives up: a live agent that loopback cannot reach. */
export const LEASE_HELD_ATTEMPTS: number = 3;

export interface OpenAgentClientSteps<C> {
  /** Chooses a transport and builds a client on it (unopened). */
  choose(): Promise<{ readonly client: C; readonly mode: 'loopback' | 'worker' }>;
  open(client: C): Promise<void>;
  close(client: C): Promise<void>;
  /**
   * The accounts back to the installed agent `client` is open on, before anything else is sent.
   * Where the browser keeps them, the next choice is the in-page agent.
   */
  bringBack(client: C): Promise<'on-the-installed-agent' | 'browser-keeps-them'>;
  probe(): Promise<LoopbackProbe>;
  /** The in-page agent, for a standby that reads the lease. */
  inPage(): Promise<InPageAgent>;
  readonly clock: Clock;
}

/** The library's client rethrows this refusal as it is (InternalServiceWasmClient.init). */
export function isLeaseHeld(error: unknown): boolean {
  return error instanceof AgentLeaseHeldError;
}

/** Whether `client` is the one to go on with; closed if it is not, or if that cannot be known. */
async function broughtBack<C>(steps: OpenAgentClientSteps<C>, client: C): Promise<boolean> {
  try {
    if (await steps.bringBack(client) === 'on-the-installed-agent') return true;
  } catch (error: unknown) {
    await steps.close(client);
    throw error;
  }
  await steps.close(client);
  return false;
}

export async function openAgentClient<C>(steps: OpenAgentClientSteps<C>): Promise<{ client: C; mode: 'loopback' | 'worker' }> {
  for (let refusals: number = 0; ; refusals += 1) {
    const chosen: { readonly client: C; readonly mode: 'loopback' | 'worker' } = await steps.choose();
    try {
      await steps.open(chosen.client);
      if (chosen.mode === 'worker' || await broughtBack(steps, chosen.client)) return { client: chosen.client, mode: chosen.mode };
    } catch (error: unknown) {
      if (!isLeaseHeld(error) || refusals + 1 >= LEASE_HELD_ATTEMPTS) throw error;
      // The installed agent is the writer: reach it if it answers (the next choice probes too).
      if (await steps.probe() === 'answers') continue;
      // Rare, so the lease reader loads only here (installed-lease.ts), off the landing path.
      const { installedLeaseLapsesInMs } = await import('./installed-lease');
      await steps.clock.sleep(await installedLeaseLapsesInMs(await steps.inPage(), steps.clock));
    }
  }
}
