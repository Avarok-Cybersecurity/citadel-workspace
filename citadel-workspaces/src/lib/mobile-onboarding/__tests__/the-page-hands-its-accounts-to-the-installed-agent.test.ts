/**
 * handOverThisPage over scripted agents. The agents are the library's `HandoverPort`s (the
 * library's own handover runs for real); only the in-page agent's standby start is a stand-in,
 * because a real one is a Web Worker running the agent's WASM, which node cannot host.
 */
import { describe, expect, it } from 'vitest';
import { HandoverRefusedError, type AccountRecords, type HandoverPort, type InPageAgent, type InternalServiceRequest, type InternalServiceResponse, type StandbyAgent, type WriterLease } from 'citadel-internal-service-wasm-client';
import { HandoverUnmirroredError, handOverThisPage, handoverFailureText, movedSessions, type Clock, type InstalledAgentWriter, type PageHandoverSteps } from '../installed-agent-handover';

const ALICE: bigint = 7n;
const INSTALLED_LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 40_000n };
const RECORDS: AccountRecords = { lease: null, records: [{ key: { KeptSession: { cid: ALICE } }, generation: { lease: 1n, seq: 1n }, bytes: new Uint8Array([1]) }] };

interface Script { log: string[]; signedInAfterPolls: number; refuseImport: boolean; standbyFails: boolean; standbyClosed: string | null }

function agent(name: string, s: Script): HandoverPort {
  let polls: number = 0;
  return {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      const kind: string = Object.keys(r)[0] ?? '';
      s.log.push(`${name} ${kind}`);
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

function page(s: Script, clock: Clock): { steps: PageHandoverSteps; mirror: () => void; late: bigint[][] } {
  const inPage: HandoverPort = agent('in-page', s);
  const installed: HandoverPort = agent('installed', s);
  const standby: HandoverPort = agent('standby', s);
  let bound: HandoverPort = inPage;
  let tick: () => void = (): void => undefined;
  const late: bigint[][] = [];
  // Stand-in: the standby's start (a Web Worker) and close; its requests are the scripted agent's.
  const standbyAgent: StandbyAgent = { request: standby.request, close: (why: string): void => { s.standbyClosed = why; } } as unknown as StandbyAgent;
  const steps: PageHandoverSteps = {
    inPage: { startStandby: async (): Promise<StandbyAgent> => {
      s.log.push('start standby');
      if (s.standbyFails) throw new Error('the standby did not start');
      return standbyAgent;
    } } as unknown as InPageAgent,
    boundAgent: { request: (r: InternalServiceRequest): Promise<InternalServiceResponse> => bound.request(r) },
    endInPage: async (): Promise<void> => { s.log.push('end in-page'); },
    bindInstalled: async (): Promise<void> => { s.log.push('bind installed'); bound = installed; },
    leaseTtlMs: 30_000,
    mirrorEveryMs: 10_000,
    signInWithinMs: 5_000,
    clock,
    every: (run: () => void): (() => void) => { tick = run; return (): void => { tick = (): void => undefined; }; },
    mirrorFailed: (error: unknown): void => { throw error; },
    notSignedIn: (cids: readonly bigint[]): void => { late.push([...cids]); },
  };
  return { steps, mirror: (): void => tick(), late };
}

function fakeClock(): Clock & { slept: number[] } {
  let now: number = 10_000;
  const slept: number[] = [];
  return { slept, now: (): number => now, sleep: async (ms: number): Promise<void> => { slept.push(ms); now += ms; } };
}

const script = (over: Partial<Script> = {}): Script => ({ log: [], signedInAfterPolls: 0, refuseImport: false, standbyFails: false, standbyClosed: null, ...over });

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
    const clock: Clock & { slept: number[] } = fakeClock();
    const p: { steps: PageHandoverSteps; mirror: () => void; late: bigint[][] } = page(s, clock);
    await handOverThisPage(p.steps);
    expect(s.log.filter((l: string): boolean => l === 'installed GetSessions')).toHaveLength(4);
    expect(p.late).toEqual([]);
  });

  it('says which sessions were not signed in when the wait runs out', async () => {
    const s: Script = script({ signedInAfterPolls: 1_000 });
    const p: { steps: PageHandoverSteps; mirror: () => void; late: bigint[][] } = page(s, fakeClock());
    await handOverThisPage(p.steps);
    expect(p.late).toEqual([[ALICE]]);
  });

  it('keeps mirroring while the installed agent lives, one mirror at a time', async () => {
    const s: Script = script();
    const p: { steps: PageHandoverSteps; mirror: () => void; late: bigint[][] } = page(s, fakeClock());
    await handOverThisPage(p.steps);
    s.log.length = 0;
    p.mirror();
    p.mirror();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.log).toEqual(['installed ExportAccountRecords', 'standby ImportAccountRecords']);
  });

  it('lets the in-page agent take over only once the installed agent’s lease has lapsed', async () => {
    const s: Script = script();
    const clock: Clock & { slept: number[] } = fakeClock();
    const writer: InstalledAgentWriter = await handOverThisPage(page(s, clock).steps);
    clock.slept.length = 0;
    await writer.release(clock);
    expect(clock.slept).toEqual([40_000 - 10_000]);
    expect(s.standbyClosed).toMatch(/in-page agent takes over/);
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
