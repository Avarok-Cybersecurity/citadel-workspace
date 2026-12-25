/**
 * handOverThisPage over scripted agents. The agents are the library's `HandoverPort`s (the
 * library's own handover and mirror schedule run for real); only the in-page agent's standby start
 * is a stand-in, because a real one is a Web Worker running the agent's WASM, which node cannot
 * host. The page's timer is run by hand, so each mirror happens when the test says.
 */
import { describe, expect, it } from 'vitest';
import { HandoverRefusedError, type AccountRecords, type HandoverPort, type InPageAgent, type InternalServiceRequest, type InternalServiceResponse, type MirrorResult, type MirrorTimer, type StandbyAgent, type WriterLease } from 'citadel-internal-service-wasm-client';
import { HandoverUnmirroredError, handOverThisPage, handoverFailureText, movedSessions, type PageHandoverSteps } from '../installed-agent-handover';
import type { Clock, InstalledAgentWriter } from '../installed-agent-writer';
import { NO_PROOFS } from './no-proofs';

const ALICE: bigint = 7n;
const INSTALLED_LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 40_000n };
const RECORDS: AccountRecords = { lease: null, records: [{ key: { KeptSession: { cid: ALICE } }, generation: { lease: 1n, seq: 1n }, bytes: new Uint8Array([1]) }] };

interface Script { log: string[]; signedInAfterPolls: number; refuseImport: boolean; standbyFails: boolean; standbyClosed: string | null; mirrorFails: boolean; lendsNothing: boolean; movedForGood: number }

function agent(name: string, s: Script): HandoverPort {
  let polls: number = 0;
  return {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      const kind: string = Object.keys(r)[0] ?? '';
      s.log.push(`${name} ${kind}`);
      if ('GetWriterLease' in r && name === 'standby') return { WriterLeaseState: { cid: 0n, lease: { ...INSTALLED_LEASE, holder: 'InPageAgent' }, request_id: null } };
      // After the handover's own first mirror, a scheduled one can be made to fail.
      if ('ExportAccountRecords' in r && name === 'installed' && s.mirrorFails && s.log.includes('standby ImportAccountRecords')) throw new Error('the installed agent did not export');
      if ('ExportAccountRecords' in r && name === 'installed' && s.lendsNothing) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'to itself', request_id: null, detail: 'NotOnThisSystem' } };
      if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { ...RECORDS, lease: name === 'installed' ? INSTALLED_LEASE : null }, request_id: null } };
      if ('ImportAccountRecords' in r) {
        if (s.refuseImport && name === 'installed') return { HandoverFailure: { cid: 0n, reason: 'TwoWriters', message: 'two writers', request_id: null } };
        return { AccountRecordsImported: { cid: 0n, lease: INSTALLED_LEASE, written: [{ KeptSession: { cid: ALICE } }], request_id: null } };
      }
      if ('GetSessions' in r) {
        polls += 1;
        const sessions: { cid: bigint }[] = polls > s.signedInAfterPolls ? [{ cid: ALICE }] : [];
        return { GetSessionsResponse: { cid: 0n, sessions, signed_out: [], request_id: null } } as unknown as InternalServiceResponse;
      }
      throw new Error(`unscripted ${kind}`);
    },
  };
}

/** The page's timer, run by hand: `due` is the one mirror the schedule has set. */
interface HandTimer extends MirrorTimer { due: (() => void) | null; intervals: number[] }
function handTimer(): HandTimer {
  const t: HandTimer = {
    due: null,
    intervals: [],
    set: (run: () => void, ms: number): unknown => { t.due = run; t.intervals.push(ms); return run; },
    clear: (handle: unknown): void => { if (t.due === handle) t.due = null; },
  };
  return t;
}

interface Page {
  steps: PageHandoverSteps;
  /** Runs the mirror the schedule set, and lets it settle. */
  mirror: () => Promise<void>;
  late: bigint[][];
  outcomes: MirrorResult[];
  nothingLent: number[];
  timer: HandTimer;
  /** The page's client leaves the installed agent (any transport change), or binds to it again. */
  leave: () => void;
  rebind: () => void;
  stops: number;
}

function page(s: Script, clock: Clock): Page {
  const inPage: HandoverPort = agent('in-page', s);
  const installed: HandoverPort = agent('installed', s);
  const standby: HandoverPort = agent('standby', s);
  let bound: HandoverPort = inPage;
  let onBound: () => void = (): void => undefined;
  let onLeft: () => void = (): void => undefined;
  const timer: HandTimer = handTimer();
  // Stand-in: the standby's start (a Web Worker) and close; its requests are the scripted agent's.
  const standbyAgent: StandbyAgent = { request: standby.request, close: (why: string): void => { s.log.push('close standby'); s.standbyClosed = why; } } as unknown as StandbyAgent;
  const p: Page = {
    late: [],
    outcomes: [],
    nothingLent: [],
    timer,
    stops: 0,
    mirror: async (): Promise<void> => {
      const run: (() => void) | null = timer.due;
      timer.due = null;
      run?.();
      await new Promise((r) => setTimeout(r, 0));
    },
    leave: (): void => onLeft(),
    rebind: (): void => onBound(),
    steps: {
      inPage: { startStandby: async (): Promise<StandbyAgent> => {
        s.log.push('start standby');
        if (s.standbyFails) throw new Error('the standby did not start');
        return standbyAgent;
      } } as unknown as InPageAgent,
      boundAgent: { request: (r: InternalServiceRequest): Promise<InternalServiceResponse> => bound.request(r) },
      endInPage: async (): Promise<void> => { s.log.push('end in-page'); },
      bindInstalled: async (): Promise<void> => { s.log.push('bind installed'); bound = installed; },
      proofs: NO_PROOFS, onOwnCopiesGiven: (): void => undefined, watchSignIns: (): (() => void) => (): void => undefined,
      installedPageValues: async (): Promise<'takes-page-values'> => 'takes-page-values',
      leaseTtlMs: 30_000,
      mirrorEveryMs: 10_000,
      signInWithinMs: 5_000,
      clock,
      timer,
      onMirror: (result: MirrorResult): void => { p.outcomes.push(result); },
      movedForGood: (): void => { s.movedForGood += 1; },
      onNothingLent: (currentUntilMs: number): void => { p.nothingLent.push(currentUntilMs); }, mirroringStopped: (): void => { p.stops += 1; s.log.push('mirroring stopped'); },
      onKeptSessionsBack: (): void => undefined,
      onLeaseRecovered: (): void => undefined,
      watchBinding: (whenBound: () => void, whenLeft: () => void): (() => void) => {
        onBound = whenBound;
        onLeft = whenLeft;
        return (): void => { onBound = (): void => undefined; onLeft = (): void => undefined; };
      },
      notSignedIn: (cids: readonly bigint[]): void => { p.late.push([...cids]); },
    },
  };
  return p;
}

function fakeClock(): Clock & { slept: number[] } {
  let now: number = 10_000;
  const slept: number[] = [];
  return { slept, now: (): number => now, sleep: async (ms: number): Promise<void> => { slept.push(ms); now += ms; } };
}

const script = (over: Partial<Script> = {}): Script => ({ log: [], signedInAfterPolls: 0, refuseImport: false, standbyFails: false, standbyClosed: null, mirrorFails: false, lendsNothing: false, movedForGood: 0, ...over });

describe('handing this page to the installed agent', () => {
  it('takes the records, ends the in-page agent, binds the installed one, and mirrors into a standby', async () => {
    const s: Script = script();
    await handOverThisPage(page(s, fakeClock()).steps);
    expect(s.log).toEqual([
      'in-page ExportAccountRecords', 'end in-page', 'bind installed', 'installed ImportAccountRecords',
      'start standby', 'installed ExportAccountRecords', 'standby ImportAccountRecords', 'installed GetSessions',
    ]);
  });

  it('waits for the installed agent to sign the moved sessions in before the page claims them', async () => {
    const s: Script = script({ signedInAfterPolls: 3 });
    const p: Page = page(s, fakeClock());
    await handOverThisPage(p.steps);
    expect(s.log.filter((l: string): boolean => l === 'installed GetSessions')).toHaveLength(4);
    expect(p.late).toEqual([]);
  });

  it('says which sessions were not signed in when the wait runs out', async () => {
    const p: Page = page(script({ signedInAfterPolls: 1_000 }), fakeClock());
    await handOverThisPage(p.steps);
    expect(p.late).toEqual([[ALICE]]);
  });

  it('mirrors on the library schedule, at the configured interval, one mirror at a time', async () => {
    const s: Script = script();
    const p: Page = page(s, fakeClock());
    await handOverThisPage(p.steps);
    expect(p.timer.intervals).toEqual([10_000]);
    s.log.length = 0;
    await p.mirror();
    await p.mirror();
    expect(s.log).toEqual(['installed ExportAccountRecords', 'standby ImportAccountRecords', 'installed ExportAccountRecords', 'standby ImportAccountRecords']);
    expect(p.outcomes).toHaveLength(2);
    expect(p.outcomes.every((r: MirrorResult): boolean => 'lease' in r)).toBe(true);
  });

  it('reports a mirror that failed, and goes on mirroring', async () => {
    const p: Page = page(script({ mirrorFails: true }), fakeClock());
    await handOverThisPage(p.steps);
    await p.mirror();
    expect(p.outcomes).toHaveLength(1);
    expect('error' in (p.outcomes[0] as MirrorResult)).toBe(true);
    expect(p.timer.due).not.toBeNull();
  });

  it('stops on a transport change, and back on the installed agent gives the kept sessions back before it mirrors again', async () => {
    const s: Script = script();
    const p: Page = page(s, fakeClock());
    const writer: InstalledAgentWriter = await handOverThisPage(p.steps);
    p.leave();
    expect(writer.mirroring()).toBe(false);
    expect(p.timer.due).toBeNull();
    expect(p.stops).toBe(1);
    expect(writer.returning()).not.toBeNull();
    s.log.length = 0;
    p.rebind();
    p.rebind();
    // A restart lost them, and a mirror before they are back would tell the standby they were removed.
    expect(writer.mirroring()).toBe(false);
    expect(await writer.keptSessionsBack()).toEqual({ kind: 'given-back', given: [ALICE], settled: { held: [ALICE], signedOut: [], late: [] } });
    expect(s.log).toEqual(['standby ExportAccountRecords', 'installed ImportAccountRecords', 'installed GetSessions']);
    expect(writer.mirroring()).toBe(true);
    expect(writer.returning()).toBeNull();
    expect(p.timer.intervals).toEqual([10_000, 10_000]);
    await p.mirror();
    expect(s.log.slice(3)).toEqual(['installed ExportAccountRecords', 'standby ImportAccountRecords']);
  });

  it('lets the in-page agent take over only once the installed agent’s lease has lapsed', async () => {
    const s: Script = script();
    const clock: Clock & { slept: number[] } = fakeClock();
    const p: Page = page(s, clock);
    const writer: InstalledAgentWriter = await handOverThisPage(p.steps);
    clock.slept.length = 0;
    await writer.release(clock);
    expect(clock.slept).toEqual([40_000 - 10_000]);
    expect(s.standbyClosed).toMatch(/in-page agent takes over/);
    // Mirroring stopped before the standby closed, and the binding is no longer followed.
    expect(s.log.slice(-2)).toEqual(['mirroring stopped', 'close standby']);
    p.rebind();
    expect(writer.mirroring()).toBe(false);
  });

  it('reaches the page as a typed refusal with words a person can act on', async () => {
    const s: Script = script({ refuseImport: true });
    const error: unknown = await handOverThisPage(page(s, fakeClock()).steps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HandoverRefusedError);
    expect((error as HandoverRefusedError).reason).toBe('TwoWriters');
    expect(handoverFailureText(error)).toMatch(/nothing was moved/);
    expect(handoverFailureText(new Error('socket closed'))).toMatch(/stopped answering/);
  });
});

describe('a handover to an agent that keeps its accounts to itself', () => {
  it('is a move like any other, said once, and nothing is copied', async () => {
    const s: Script = script({ lendsNothing: true });
    const p: Page = page(s, fakeClock());
    const writer: InstalledAgentWriter = await handOverThisPage(p.steps);
    expect(s.movedForGood).toBe(1);
    expect(p.timer.intervals, 'the page notes it at once').toEqual([0]);
    await p.mirror();
    expect(p.nothingLent).toEqual([Number(INSTALLED_LEASE.expires_at_ms)]);
    expect(s.log).toContain('installed GetSessions');
    expect(writer.copyCurrentUntilMs()).toBe(Number(INSTALLED_LEASE.expires_at_ms));
  });

  it('is not said of one that lends', async () => {
    const s: Script = script();
    await handOverThisPage(page(s, fakeClock()).steps);
    expect(s.movedForGood).toBe(0);
  });
});

describe('a handover that fails after the installed agent took the accounts', () => {
  it('is told apart, so the page stays with the agent that now holds them', async () => {
    const s: Script = script({ standbyFails: true });
    const error: unknown = await handOverThisPage(page(s, fakeClock()).steps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HandoverUnmirroredError);
    expect(s.log).toContain('installed ImportAccountRecords');
  });

  it('is not claimed for a refusal before the import', async () => {
    const error: unknown = await handOverThisPage(page(script({ refuseImport: true }), fakeClock()).steps).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(HandoverUnmirroredError);
  });
});

describe('movedSessions', () => {
  it('reads the kept sessions out of what the import wrote', () => {
    expect(movedSessions(['Identity', { Account: { cid: 1n } }, { KeptSession: { cid: 2n } }])).toEqual([2n]);
  });
});
