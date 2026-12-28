/**
 * A browser whose standby knows a newer lease than the installed agent holds: every mirror is
 * refused (`LeaseHeld`) for good, since the agent only renews its older lease (2026-12-20, the
 * notice on every reload and a copy frozen weeks back). The page now has the agent take a lease
 * above both, by a proper hand-over where the browser's agent had been the writer, and mirrors
 * again; it tries once, and a refusal that outlives it is said, not looped on.
 *
 * TEST FAKE: the two ports apply the lease rules the agents apply (follow refuses a lease older
 * than the one known; a take is above both), which the agent's own tests hold
 * (kernel/handover/lease_stuck_tests.rs). The writer under test, its schedule and the recovery
 * are the shipped ones; the timer is run by hand.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AccountRecord, HandoverPort, InternalServiceRequest, InternalServiceResponse, MirrorResult, MirrorTimer, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import { keepMirrored, type Clock, type InstalledAgentWriter } from '../installed-agent-writer';
import type { LeaseRecovered } from '../lease-recovery';
import { NO_PROOFS } from './no-proofs';

type Outcome = LeaseRecovered | { readonly kind: 'failed'; readonly error: unknown };

interface World {
  standby: WriterLease;
  installed: WriterLease;
  /** What the browser's own agent wrote while it was the writer. */
  standbyRecords: AccountRecord[];
  /** What the installed agent was handed. */
  handed: AccountRecord[];
  /** The installed agent cannot be made to take a lease. */
  takeFails: boolean;
  /** The standby cannot write a record: a refusal that is not about the lease. */
  standbyCannotWrite: boolean;
  log: string[];
}

const refusal = (reason: string, message: string): InternalServiceResponse =>
  ({ HandoverFailure: { cid: 0n, reason, message, request_id: null } }) as unknown as InternalServiceResponse;

function port(name: 'standby' | 'installed', w: World): HandoverPort {
  return {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      w.log.push(`${name} ${Object.keys(r)[0]}`);
      if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: w[name], request_id: null } };
      if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: w[name], records: name === 'standby' ? w.standbyRecords : [] }, request_id: null } };
      if (!('ImportAccountRecords' in r)) throw new Error(`not scripted: ${Object.keys(r)[0]}`);
      const given: WriterLease | null = r.ImportAccountRecords.records.lease;
      if (name === 'standby') {
        if (w.standbyCannotWrite) return refusal('Store', '1 of 3 mirrored record(s) could not be written');
        // lease.rs `follow`: a lease older than the one known is not followed.
        if (given === null || w.standby.generation > given.generation) return refusal('LeaseHeld', `this agent knows a lease of generation ${w.standby.generation} it cannot follow past`);
        w.standby = given;
        return { AccountRecordsImported: { cid: 0n, lease: given, written: [], request_id: null } };
      }
      if (w.takeFails) return refusal('Store', 'the disk is full');
      // lease.rs `hand_over`: above both sides'.
      const above: bigint = (w.installed.generation > (given?.generation ?? 0n) ? w.installed.generation : given?.generation ?? 0n) + 1n;
      w.installed = { holder: 'InstalledAgent', generation: above, expires_at_ms: 99_000n };
      w.handed = r.ImportAccountRecords.records.records;
      return { AccountRecordsImported: { cid: 0n, lease: w.installed, written: w.handed.map((rec: AccountRecord) => rec.key), request_id: null } };
    },
  };
}

const ACCOUNT: AccountRecord = { key: { Account: { cid: 7n } }, generation: { lease: 900n, seq: 1n }, bytes: new Uint8Array([1]) };
/** The agent still renews the lease it took long ago (100); the standby knows one taken since (900). */
const stuck = (holder: WriterLease['holder'], over: Partial<World> = {}): World => ({
  installed: { holder: 'InstalledAgent', generation: 100n, expires_at_ms: 40_000n },
  standby: { holder, generation: 900n, expires_at_ms: 5_000n },
  standbyRecords: holder === 'InPageAgent' ? [ACCOUNT] : [], handed: [], takeFails: false, standbyCannotWrite: false, log: [], ...over,
});

interface Page { writer: InstalledAgentWriter; mirrors: MirrorResult[]; recovered: Outcome[]; runTimer(): Promise<void> }
const clock: Clock = { now: (): number => 0, sleep: async (): Promise<void> => undefined };
const turns = async (): Promise<void> => { for (let i: number = 0; i < 12; i += 1) await Promise.resolve(); };
/** The mirror's own turns, the recovery's module (loaded on first use), then the recovery's turns. */
const settle = async (): Promise<void> => { await turns(); await vi.dynamicImportSettled(); await turns(); };

function page(w: World): Page {
  const mirrors: MirrorResult[] = [];
  const recovered: Outcome[] = [];
  const timer: MirrorTimer & { due: (() => void) | null } = {
    due: null,
    set: (run: () => void): unknown => { timer.due = run; return run; },
    clear: (handle: unknown): void => { if (timer.due === handle) timer.due = null; },
  };
  const standby: StandbyAgent = { request: port('standby', w).request, close: (): void => undefined } as unknown as StandbyAgent;
  const writer: InstalledAgentWriter = keepMirrored(port('installed', w), standby, w.installed, 10_000, 'nothing-owed', {
    installedPageValues: async (): Promise<'takes-page-values'> => 'takes-page-values', proofs: NO_PROOFS, onOwnCopiesGiven: (): void => undefined, watchSignIns: (): (() => void) => (): void => undefined,
    leaseTtlMs: 30_000, mirrorEveryMs: 10_000, signInWithinMs: 5_000, clock, timer,
    onMirror: (result: MirrorResult): void => { mirrors.push(result); }, onNothingLent: (): void => undefined, mirroringStopped: (): void => undefined,
    onKeptSessionsBack: (): void => undefined,
    onLeaseRecovered: (outcome: Outcome): void => { recovered.push(outcome); },
    watchBinding: (): (() => void) => (): void => undefined,
    notSignedIn: (): void => undefined,
  });
  return { writer, mirrors, recovered, runTimer: async (): Promise<void> => { const due: (() => void) | null = timer.due; timer.due = null; due?.(); await settle(); } };
}

const landed = (result: MirrorResult | undefined): boolean => result !== undefined && 'lease' in result;

describe('a mirror refused because the standby knows a newer lease', () => {
  it('where the browser\'s agent had been the writer, hands its records over, and the next mirror lands', async () => {
    const w: World = stuck('InPageAgent');
    const p: Page = page(w);
    await p.runTimer();
    expect(landed(p.mirrors[0])).toBe(false);
    expect(p.recovered).toEqual([{ kind: 'handed-over', lease: w.installed, written: 1 }]);
    expect(w.handed).toEqual([ACCOUNT]);
    expect(w.installed.generation).toBeGreaterThan(900n);

    await p.runTimer();
    expect(landed(p.mirrors[1])).toBe(true);
    expect(w.standby).toEqual(w.installed);
  });

  it('where the standby only ever followed the agent, has the agent take a lease above it, carrying nothing', async () => {
    const w: World = stuck('InstalledAgent');
    const p: Page = page(w);
    await p.runTimer();
    expect(p.recovered).toEqual([{ kind: 'lease-taken', lease: w.installed }]);
    expect(w.handed).toEqual([]);
    expect(w.log).not.toContain('standby ExportAccountRecords');
    await p.runTimer();
    expect(landed(p.mirrors[1])).toBe(true);
  });

  it('is tried once: a recovery that fails is said, and later refusals are not answered again', async () => {
    const w: World = stuck('InPageAgent', { takeFails: true });
    const p: Page = page(w);
    await p.runTimer();
    expect(p.recovered).toHaveLength(1);
    expect(p.recovered[0].kind).toBe('failed');
    await p.runTimer();
    await p.runTimer();
    expect(p.mirrors.map(landed)).toEqual([false, false, false]);
    expect(p.recovered).toHaveLength(1);
    expect(w.log.filter((l: string): boolean => l === 'installed ImportAccountRecords')).toHaveLength(1);
  });

  it('leaves a mirror refused for any other reason alone: nothing is handed over a record that would not write', async () => {
    const w: World = stuck('InPageAgent', { standbyCannotWrite: true });
    const p: Page = page(w);
    await p.runTimer();
    expect(landed(p.mirrors[0])).toBe(false);
    expect(p.recovered).toEqual([]);
    expect(w.log).not.toContain('installed ImportAccountRecords');
  });

  it('does nothing where the standby can follow the agent\'s lease and the mirror lands', async () => {
    const w: World = stuck('InstalledAgent');
    w.standby = { ...w.standby, generation: 50n };
    const p: Page = page(w);
    await p.runTimer();
    expect(landed(p.mirrors[0])).toBe(true);
    expect(p.recovered).toEqual([]);
  });
});
