/**
 * openAgentClient when the in-page agent is refused because the installed agent holds the writer
 * lease. The lease is read through the library's real `writerLease` over a scripted standby; the
 * standby's start is a stand-in, since a real one is a Web Worker node cannot host.
 */
import { describe, expect, it } from 'vitest';
import { AgentLeaseHeldError, type InPageAgent, type InternalServiceRequest, type InternalServiceResponse, type StandbyAgent } from 'citadel-internal-service-wasm-client';
import { LEASE_HELD_ATTEMPTS, openAgentClient, type OpenAgentClientSteps } from '../open-agent-client';
import type { Clock } from '../installed-agent-writer';
import type { LoopbackProbe } from '../transport-choice';

type Mode = 'loopback' | 'worker';
interface Run { log: string[]; slept: number[]; standbyClosed: boolean }

function steps(opens: readonly (Mode | 'lease-held')[], probes: readonly LoopbackProbe[], leaseExpiresAtMs: bigint, run: Run): OpenAgentClientSteps<number> {
  let chosen: number = 0;
  let probed: number = 0;
  const now: number = 1_000;
  const clock: Clock = { now: (): number => now, sleep: async (ms: number): Promise<void> => { run.slept.push(ms); } };
  const standby: StandbyAgent = {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      run.log.push(`standby ${Object.keys(r)[0]}`);
      return { WriterLeaseState: { cid: 0n, lease: { holder: 'InstalledAgent', generation: 3n, expires_at_ms: leaseExpiresAtMs }, request_id: null } } as InternalServiceResponse;
    },
    close: (): void => { run.standbyClosed = true; },
  } as unknown as StandbyAgent;
  return {
    choose: async (): Promise<{ client: number; mode: Mode }> => {
      const i: number = chosen++;
      const outcome: Mode | 'lease-held' = opens[i] ?? 'worker';
      run.log.push(`choose ${outcome === 'lease-held' ? 'worker' : outcome}`);
      return { client: i, mode: outcome === 'lease-held' ? 'worker' : outcome };
    },
    open: async (client: number): Promise<void> => {
      // As the client that opens the transport rethrows it: the refusal itself.
      if (opens[client] === 'lease-held') throw new AgentLeaseHeldError('lease_held');
      run.log.push(`open ${client}`);
    },
    probe: async (): Promise<LoopbackProbe> => { run.log.push('probe'); return probes[probed++] ?? 'silent'; },
    inPage: async (): Promise<InPageAgent> => ({ startStandby: async (): Promise<StandbyAgent> => standby }) as unknown as InPageAgent,
    close: async (client: number): Promise<void> => { run.log.push(`close ${client}`); },
    bringBack: async (): Promise<'on-the-installed-agent'> => 'on-the-installed-agent',
    clock,
  };
}

const fresh = (): Run => ({ log: [], slept: [], standbyClosed: false });

describe('a page refused by the installed agent’s lease', () => {
  it('reaches the installed agent when loopback answers again', async () => {
    const run: Run = fresh();
    const opened: { client: number; mode: Mode } = await openAgentClient(steps(['lease-held', 'loopback'], ['answers'], 0n, run));
    expect(opened.mode).toBe('loopback');
    expect(run.log).toEqual(['choose worker', 'probe', 'choose loopback', 'open 1']);
    expect(run.slept).toEqual([]);
  });

  it('waits until a gone agent’s lease lapses, then starts the in-page agent', async () => {
    const run: Run = fresh();
    const opened: { client: number; mode: Mode } = await openAgentClient(steps(['lease-held', 'worker'], ['silent'], 31_000n, run));
    expect(opened.mode).toBe('worker');
    expect(run.slept).toEqual([30_000]);
    expect(run.log).toEqual(['choose worker', 'probe', 'standby GetWriterLease', 'choose worker', 'open 1']);
    expect(run.standbyClosed).toBe(true);
  });

  it('gives up after a bounded number of refusals, with the refusal itself', async () => {
    const run: Run = fresh();
    const always: ('lease-held')[] = Array.from({ length: LEASE_HELD_ATTEMPTS + 2 }, (): 'lease-held' => 'lease-held');
    await expect(openAgentClient(steps(always, [], 0n, run))).rejects.toBeInstanceOf(AgentLeaseHeldError);
    expect(run.log.filter((l: string): boolean => l.startsWith('choose'))).toHaveLength(LEASE_HELD_ATTEMPTS);
  });

  it('passes any other failure straight through', async () => {
    const run: Run = fresh();
    const s: OpenAgentClientSteps<number> = steps(['worker'], [], 0n, run);
    await expect(openAgentClient({ ...s, open: async (): Promise<void> => { throw new Error('did not open'); } })).rejects.toThrow('did not open');
    expect(run.log).toEqual(['choose worker']);
  });
});
