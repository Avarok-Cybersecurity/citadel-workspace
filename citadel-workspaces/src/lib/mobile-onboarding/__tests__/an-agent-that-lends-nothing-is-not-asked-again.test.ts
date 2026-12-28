/**
 * An installed agent may keep its accounts to itself (it cannot tell which user a connection comes
 * from). The page goes on with it, asks no more and shows no lasting notice; only an agent that
 * comes back is asked again, since it may answer otherwise. Any other refusal is asked again.
 *
 * TEST FAKE: the port scripts the agent's refusal; the writer and its schedule are the shipped ones,
 * the timer is run by hand.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AccountRecords, HandoverPort, HandoverRefusalDetail, InternalServiceRequest, InternalServiceResponse, MirrorResult, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import { keepMirrored } from '../installed-agent-writer';
import { NO_PROOFS } from './no-proofs';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 4n, expires_at_ms: 40_000n };

interface World { follows: AccountRecords[]; asked: number; failures: number; refusals: number; stopped: number; pending: boolean; rebind: () => void; signIn: () => void; runTimer: () => Promise<void> }

function world(detail: HandoverRefusalDetail): World {
  let due: (() => void) | null = null;
  const w: World = {
    follows: [], asked: 0, failures: 0, refusals: 0, stopped: 0, rebind: (): void => undefined, signIn: (): void => undefined,
    get pending(): boolean { return due !== null; },
    runTimer: async (): Promise<void> => {
      const run: (() => void) | null = due;
      due = null;
      run?.();
      await new Promise((r: (v: unknown) => void): void => { setTimeout(r, 0); });
    },
  };
  const installed: HandoverPort = {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      if (!('ExportAccountRecords' in r)) throw new Error(`not scripted: ${Object.keys(r)[0]}`);
      w.asked += 1;
      return { HandoverFailure: { cid: 0n, reason: 'NotAPage', message: 'refused', request_id: null, detail } };
    },
  };
  // The browser has no kept sessions: nothing goes back when the agent is bound again.
  const standby: StandbyAgent = {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: { ...LEASE, holder: 'InPageAgent' }, request_id: null } };
      if ('ImportAccountRecords' in r) {
        w.follows.push(r.ImportAccountRecords.records);
        return { AccountRecordsImported: { cid: 0n, lease: LEASE, written: [], request_id: null } };
      }
      return { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: [] }, request_id: null } };
    },
    close: (): void => undefined,
  } as unknown as StandbyAgent;
  keepMirrored(installed, standby, LEASE, 0, 'nothing-owed', {
    leaseTtlMs: 30_000, mirrorEveryMs: 10_000, signInWithinMs: 5_000,
    clock: { now: (): number => 0, sleep: async (): Promise<void> => undefined },
    timer: { set: (run: () => void): unknown => { due = run; return run; }, clear: (): void => { due = null; } },
    installedPageValues: async (): Promise<'lends-file-keys'> => 'lends-file-keys',
    proofs: NO_PROOFS,
    onMirror: (r: MirrorResult): void => { if ('error' in r) w.failures += 1; },
    onNothingLent: (currentUntilMs: number, failed: unknown): void => { expect([currentUntilMs, failed]).toEqual([Number(LEASE.expires_at_ms), null]); w.refusals += 1; },
    mirroringStopped: (): void => { w.stopped += 1; },
    onKeptSessionsBack: (): void => undefined, onLeaseRecovered: (): void => undefined, onOwnCopiesGiven: (): void => undefined,
    watchBinding: (bound: () => void): (() => void) => { w.rebind = bound; return (): void => undefined; },
    watchSignIns: (signedIn: () => void): (() => void) => { w.signIn = signedIn; return (): void => undefined; },
    notSignedIn: (): void => undefined,
  });
  return w;
}

describe('an installed agent that keeps its accounts to itself', () => {
  it('is asked once, with nothing said to have failed', async () => {
    const w: World = world('NotOnThisSystem');
    await w.runTimer();
    w.signIn();
    expect([w.asked, w.failures, w.refusals, w.stopped]).toEqual([1, 0, 1, 1]);
    expect(w.pending).toBe(false);
    expect(w.follows, 'its own copy is dated from the giving').toEqual([{ lease: LEASE, records: [] }]);
  });

  it('is asked again once it has come back', async () => {
    const w: World = world('NotOnThisSystem');
    await w.runTimer();
    w.rebind();
    await vi.waitFor((): void => expect(w.pending).toBe(true));
    await w.runTimer();
    expect([w.asked, w.failures, w.refusals]).toEqual([2, 0, 2]);
  });
});

describe('an agent that refuses one copy for another reason', () => {
  it('is asked again, and the failure is told', async () => {
    const w: World = world('Resealing');
    await w.runTimer();
    expect([w.asked, w.failures, w.refusals]).toEqual([1, 1, 0]);
    expect(w.pending).toBe(true);
  });
});
