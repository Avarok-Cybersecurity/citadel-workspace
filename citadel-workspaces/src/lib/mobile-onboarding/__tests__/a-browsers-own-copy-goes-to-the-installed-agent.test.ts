/**
 * A copy from the installed agent leaves some accounts of the browser as they were. One the browser
 * kept because it alone has the recovery root is given to that agent, which adds the root, and
 * copied again; one the agent could not read is said, never as removed.
 *
 * TEST FAKE: the ports script the agents' answers; which account is kept, and what the agent takes,
 * are its own rules (kernel/handover). The writer, its schedule and the giving are the shipped ones;
 * the timer is run by hand.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AccountRecord, HandoverPort, InternalServiceRequest, InternalServiceResponse, Mirrored, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import { leftOutSayer } from '../accounts-left-out';
import { keepMirrored, type InstalledAgentWriter, type OwnCopiesGiven } from '../installed-agent-writer';
import { NO_PROOFS } from './no-proofs';

const ALICE: bigint = 7n;
const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 4n, expires_at_ms: 40_000n };
const record = (key: AccountRecord['key']): AccountRecord => ({ key, generation: { lease: 4n, seq: 1n }, bytes: new Uint8Array([1]) });
const BROWSERS: AccountRecord[] = [record({ Account: { cid: ALICE } }), record('FileKeys'), record('PageValues')];

const NOT_HEARD = (): void => undefined;

interface World { log: string[]; given: AccountRecord['key'][]; refuses: boolean; outcomes: OwnCopiesGiven[]; writer: InstalledAgentWriter | null; whileGiving: () => void; signIn: () => void; delays: number[]; runTimer: () => Promise<void> }

/** `keeps`: how many copies the browser keeps its own account through. */
function world(keeps: number, reads: 'lends-file-keys' | 'takes-page-values', refuses: boolean): World {
  let due: (() => void) | null = null;
  let left: number = keeps;
  const w: World = {
    log: [], given: [], refuses, outcomes: [], writer: null, whileGiving: (): void => undefined, signIn: NOT_HEARD, delays: [],
    runTimer: async (): Promise<void> => {
      const run: (() => void) | null = due;
      due = null;
      run?.();
      for (let i: number = 0; i < 3; i += 1) { await new Promise((r: (v: unknown) => void): void => { setTimeout(r, 0); }); await vi.dynamicImportSettled(); }
    },
  };
  const port = (name: 'standby' | 'installed'): HandoverPort => ({
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      w.log.push(`${name} ${Object.keys(r)[0]}`);
      if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: name === 'standby' ? BROWSERS : [] }, request_id: null } };
      if (!('ImportAccountRecords' in r)) throw new Error(`not scripted: ${Object.keys(r)[0]}`);
      if (name === 'standby') {
        left -= 1;
        return { AccountRecordsImported: { cid: 0n, lease: LEASE, written: [], request_id: null, kept_own: left >= 0 ? [ALICE] : [] } };
      }
      w.whileGiving();
      if (w.refuses) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'the disk is full', request_id: null } };
      w.given = r.ImportAccountRecords.records.records.map((x: AccountRecord): AccountRecord['key'] => x.key);
      return { AccountRecordsImported: { cid: 0n, lease: LEASE, written: w.given, request_id: null } };
    },
  });
  const standby: StandbyAgent = { request: port('standby').request, close: (): void => undefined } as unknown as StandbyAgent;
  w.writer = keepMirrored(port('installed'), standby, LEASE, 0, 'nothing-owed', {
    leaseTtlMs: 30_000, mirrorEveryMs: 10_000, signInWithinMs: 5_000,
    clock: { now: (): number => 0, sleep: async (): Promise<void> => undefined },
    timer: { set: (run: () => void, ms: number): unknown => { due = run; w.delays.push(ms); return run; }, clear: (): void => { due = null; } },
    installedPageValues: async (): Promise<'lends-file-keys' | 'takes-page-values'> => reads,
    proofs: NO_PROOFS,
    onMirror: (): void => undefined, onNothingLent: (): void => undefined, mirroringStopped: (): void => undefined, onKeptSessionsBack: (): void => undefined, onLeaseRecovered: (): void => undefined,
    onOwnCopiesGiven: (outcome: OwnCopiesGiven): void => { w.outcomes.push(outcome); },
    watchBinding: (): (() => void) => (): void => undefined,
    watchSignIns: (signedIn: () => void): (() => void) => { w.signIn = signedIn; return (): void => { w.signIn = NOT_HEARD; }; },
    notSignedIn: (): void => undefined,
  });
  return w;
}
const COPY: string[] = ['installed ExportAccountRecords', 'standby ImportAccountRecords'];
const GIVE: string[] = ['standby ExportAccountRecords', 'installed ImportAccountRecords'];

describe('an account whose recovery root only the browser has', () => {
  it('is given to the installed agent with its file keys, and copied again at once', async () => {
    const w: World = world(1, 'lends-file-keys', false);
    await w.runTimer();
    expect(w.log).toEqual([...COPY, ...GIVE]);
    expect(w.given).toEqual([{ Account: { cid: ALICE } }, 'FileKeys']);
    expect(w.outcomes).toEqual([{ kind: 'given', written: 2 }]);
    await w.runTimer();
    expect(w.log).toEqual([...COPY, ...GIVE, ...COPY]);
  });

  it('mirrors nothing into a standby closed while its copies were going', async () => {
    const w: World = world(1, 'lends-file-keys', false);
    w.whileGiving = (): void => w.writer?.letGo();
    await w.runTimer();
    await w.runTimer();
    expect(w.log).toEqual([...COPY, ...GIVE]);
  });

  it('goes without the file keys to an agent that does not read them', async () => {
    const w: World = world(1, 'takes-page-values', false);
    await w.runTimer();
    expect(w.given).toEqual([{ Account: { cid: ALICE } }]);
  });

  it.each([[false], [true]])('is given once a page, however often it is kept, taken or refused (%s)', async (refuses: boolean) => {
    const w: World = world(9, 'lends-file-keys', refuses);
    for (let i: number = 0; i < 4; i += 1) await w.runTimer();
    expect(w.log).toEqual([...COPY, ...GIVE, ...COPY, ...COPY, ...COPY]);
    expect(w.outcomes.map((o: OwnCopiesGiven): string => o.kind)).toEqual([refuses ? 'failed' : 'given']);
  });
});

describe('an account signed in to in this browser', () => {
  it('is copied at once, not at the next interval', async () => {
    const w: World = world(0, 'lends-file-keys', false);
    await w.runTimer();
    w.signIn();
    expect(w.delays).toEqual([0, 10_000, 0]);
    await w.runTimer();
    expect(w.log).toEqual([...COPY, ...COPY]);
    expect(w.signIn).not.toBe(NOT_HEARD);
    w.writer?.letGo();
    expect(w.signIn).toBe(NOT_HEARD);
  });
});

describe('an account the installed agent could not read', () => {
  const mirrored = (over: Partial<Mirrored>): Mirrored => ({ lease: LEASE, leftOut: [], notProved: [], holds: null, keptOwn: [], unsentApart: [], ...over });
  const NOT_COPIED: string = "alice could not be copied to this browser, because the Citadel Agent can't read its data.";

  it('is said once a page, never as removed, and says an earlier copy is kept only where there is one', () => {
    const said: string[] = [];
    const says: (m: Mirrored) => void = leftOutSayer((cid: bigint): string | null => (cid === ALICE ? 'alice' : null), (text: string): void => { said.push(text); });
    says(mirrored({ leftOut: [ALICE], holds: [ALICE] }));
    says(mirrored({ leftOut: [ALICE], holds: [ALICE] }));
    says(mirrored({ leftOut: [8n], holds: [ALICE] }));
    expect(said).toEqual([`${NOT_COPIED} This browser keeps the older copy it already had.`, NOT_COPIED.replace('alice', 'An account')]);
    expect(said.join(' ')).not.toMatch(/delet|remov/i);
  });

  it('is not said of an account this browser has not shown it has', () => {
    const say: (text: string) => void = vi.fn();
    leftOutSayer((): null => null, say)(mirrored({ notProved: [ALICE] }));
    expect(say).not.toHaveBeenCalled();
  });
});
