/**
 * returnThisPage over scripted agents, and openAgentClient around it. The library's own return and
 * mirror schedule run for real. Stand-ins, each a browser object node cannot host: the standby's
 * start (a Web Worker running the agent's WASM), and the page's timer, run by hand.
 */
import { describe, expect, it } from 'vitest';
import {
  AgentStoreHeldError, HandoverRefusedError, type AccountProofAnswer, type AccountProofStep, type AccountRecord, type HandoverPort, type InPageAgent, type InternalServiceRequest, type InternalServiceResponse,
  type MirrorTimer, type StandbyAgent, type WriterLease,
} from 'citadel-internal-service-wasm-client';
import { openAgentClient } from '../open-agent-client';
import { returnThisPage } from '../return-to-installed-agent';
import { BrowserStoreUnreadError } from '../unread-browser-store';
import type { InstalledAgentWriter } from '../installed-agent-writer';
import { NO_PROOFS } from './no-proofs';

const ALICE: bigint = 7n;
const lease = (holder: WriterLease['holder'], expires_at_ms: bigint = 40_000n): WriterLease => ({ holder, generation: 4n, expires_at_ms });
const BROWSERS_WAS_LAST: WriterLease = lease('InPageAgent');

interface Script {
  readonly log: string[];
  everUsed: boolean;
  held: WriterLease | null;
  standby: 'starts' | 'store-held' | 'fails';
  importRefused: boolean;
  sessionsUnanswered: boolean;
  goesOnWithoutIt: boolean;
  /** The standby holds a kept session's credential. */
  keptCopy: boolean;
  /** The installed agent copies an account only to a browser that has shown it has it. */
  takesProofs: boolean;
}
const script = (over: Partial<Script> = {}): Script => ({
  log: [], everUsed: true, held: BROWSERS_WAS_LAST, standby: 'starts', importRefused: false, sessionsUnanswered: false, goesOnWithoutIt: false, keptCopy: false, takesProofs: false, ...over,
});

function port(name: 'standby' | 'installed', s: Script): HandoverPort {
  return {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      s.log.push(`${name} ${Object.keys(r)[0]}`);
      if ('AccountProof' in r) {
        const step: AccountProofStep = r.AccountProof.step;
        const answer: AccountProofAnswer = step === 'Ask' ? { Challenge: { run: new Uint8Array([1]), number: new Uint8Array([2]), connection: 'c' } }
          : 'Sign' in step ? { Signed: [{ cid: ALICE, signature: new Uint8Array([3]) }] } : { Proved: { cids: [ALICE] } };
        return { AccountProof: { cid: 0n, request_id: null, answer } };
      }
      if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: s.held, request_id: null } };
      const kept: AccountRecord[] = name === 'standby' && s.keptCopy ? [{ key: { KeptSession: { cid: ALICE } }, generation: { lease: 4n, seq: 1n }, bytes: new Uint8Array([1]) }] : [];
      if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: name === 'installed' ? lease('InstalledAgent') : s.held, records: kept }, request_id: null } };
      if ('ImportAccountRecords' in r) {
        if (s.importRefused) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'the disk is full', request_id: null } };
        return { AccountRecordsImported: { cid: 0n, lease: lease('InstalledAgent'), written: [{ KeptSession: { cid: ALICE } }], request_id: null } };
      }
      if ('GetSessions' in r) {
        if (s.sessionsUnanswered) throw new Error('the socket closed');
        return { GetSessionsResponse: { cid: 0n, sessions: [{ cid: ALICE }], signed_out: [], request_id: null } } as unknown as InternalServiceResponse;
      }
      throw new Error(`unscripted ${Object.keys(r)[0]}`);
    },
  };
}

interface Page { readonly delays: number[]; readonly late: bigint[][]; runMirror: () => Promise<void>; back: () => Promise<InstalledAgentWriter | null> }
function page(s: Script): Page {
  let due: (() => void) | null = null;
  const delays: number[] = [];
  const late: bigint[][] = [];
  const timer: MirrorTimer = { set: (run: () => void, ms: number): unknown => { due = run; delays.push(ms); return run; }, clear: (): void => { due = null; } };
  const standby: StandbyAgent = { request: port('standby', s).request, close: (): void => { s.log.push('close standby'); } } as unknown as StandbyAgent;
  const inPage: InPageAgent = {
    everUsed: async (): Promise<boolean> => s.everUsed,
    startStandby: async (): Promise<StandbyAgent> => {
      if (s.standby === 'store-held') throw new AgentStoreHeldError('citadel-agent');
      if (s.standby === 'fails') throw new Error('the worker did not load');
      s.log.push('start standby');
      return standby;
    },
  } as unknown as InPageAgent;
  return {
    delays, late,
    runMirror: async (): Promise<void> => { const run: (() => void) | null = due; due = null; run?.(); await new Promise((r) => setTimeout(r, 0)); },
    back: (): Promise<InstalledAgentWriter | null> => returnThisPage({
      inPage, installed: port('installed', s), boundAgent: port('installed', s), leaseTtlMs: 30_000, mirrorEveryMs: 10_000, signInWithinMs: 5_000,
      goesOnWithoutIt: (): boolean => s.goesOnWithoutIt,
      installedPageValues: async (): Promise<'takes-page-values'> => 'takes-page-values',
      proofs: s.takesProofs ? { ...NO_PROOFS, connection: async (): Promise<object> => s } : NO_PROOFS, onOwnCopiesGiven: (): void => undefined, watchSignIns: (): (() => void) => (): void => undefined,
      clock: { now: (): number => 10_000, sleep: async (): Promise<void> => undefined }, timer,
      onMirror: (): void => undefined, onNothingLent: (): void => undefined, mirroringStopped: (): void => { s.log.push('mirroring stopped'); }, onKeptSessionsBack: (): void => undefined, onLeaseRecovered: (): void => undefined,
      watchBinding: (): (() => void) => (): void => undefined,
      notSignedIn: (cids: readonly bigint[]): void => { late.push([...cids]); },
    }),
  };
}

const GIVEN_BACK: readonly string[] = ['start standby', 'standby GetWriterLease', 'standby ExportAccountRecords', 'installed ImportAccountRecords', 'installed GetSessions'];

describe('a page that opened on the installed agent', () => {
  it('gives back what the browser did, waits for its sessions, and copies at once', async () => {
    const s: Script = script();
    const p: Page = page(s);
    expect(await p.back()).not.toBeNull();
    expect(s.log).toEqual(GIVEN_BACK);
    expect(p.delays).toEqual([0]);
    await p.runMirror();
    expect(s.log.slice(GIVEN_BACK.length)).toEqual(['installed ExportAccountRecords', 'standby ImportAccountRecords']);
    expect(p.delays).toEqual([0, 10_000]);
  });

  it('where the installed agent was the last to have them, copies once it has the kept sessions it may have lost', async () => {
    const s: Script = script({ held: lease('InstalledAgent') });
    const p: Page = page(s);
    const writer: InstalledAgentWriter | null = await p.back();
    expect(writer?.mirroring()).toBe(false);
    await writer?.keptSessionsBack();
    expect(writer?.mirroring()).toBe(true);
    expect(s.log).toEqual(['start standby', 'standby GetWriterLease', 'standby ExportAccountRecords']);
  });

  it('gives back the kept sessions a restart took before its first copy, even where the installed agent was the last writer', async () => {
    const s: Script = script({ held: lease('InstalledAgent'), keptCopy: true });
    const p: Page = page(s);
    const writer: InstalledAgentWriter | null = await p.back();
    expect(await writer?.keptSessionsBack()).toEqual({ kind: 'given-back', given: [ALICE], settled: { held: [ALICE], signedOut: [], late: [] } });
    expect(s.log).toEqual(['start standby', 'standby GetWriterLease', 'standby ExportAccountRecords', 'installed ImportAccountRecords', 'installed GetSessions']);
    expect(p.delays).toEqual([0]);
    await p.runMirror();
    expect(s.log.slice(5)).toEqual(['installed ExportAccountRecords', 'standby ImportAccountRecords']);
  });

  it('shows the agent which accounts it has before the kept sessions go back or anything is copied, once on the connection', async () => {
    const PROOF: string[] = ['installed AccountProof', 'standby AccountProof', 'installed AccountProof'];
    const s: Script = script({ held: lease('InstalledAgent'), keptCopy: true, takesProofs: true });
    const p: Page = page(s);
    await (await p.back())?.keptSessionsBack();
    await p.runMirror();
    expect(s.log).toEqual(['start standby', 'standby GetWriterLease', 'standby ExportAccountRecords', ...PROOF, 'installed ImportAccountRecords', 'installed GetSessions', 'installed ExportAccountRecords', 'standby ImportAccountRecords']);
    const back: Script = script({ takesProofs: true });
    await page(back).back();
    expect(back.log).toEqual(['start standby', 'standby GetWriterLease', 'standby ExportAccountRecords', ...PROOF, 'installed ImportAccountRecords', 'installed GetSessions']);
  });

  it('starts nothing in a browser whose agent was never used, and leaves the store of one with no account', async () => {
    const unused: Script = script({ everUsed: false });
    expect(await page(unused).back()).toBeNull();
    expect(unused.log).toEqual([]);
    const empty: Script = script({ held: null });
    expect(await page(empty).back()).toBeNull();
    expect(empty.log).toEqual(['start standby', 'standby GetWriterLease', 'close standby']);
  });

  it('leaves the store to the in-page agent when the installed one refuses them', async () => {
    const s: Script = script({ importRefused: true });
    await expect(page(s).back()).rejects.toBeInstanceOf(HandoverRefusedError);
    expect(s.log.at(-1)).toBe('close standby');
  });

  it('does not take the accounts back from an agent that took them and then was slow to answer', async () => {
    const s: Script = script({ sessionsUnanswered: true });
    const p: Page = page(s);
    expect(await p.back()).not.toBeNull();
    expect(p.late).toEqual([[ALICE]]);
  });

  it('says that it cannot know, or that another tab does, when the store cannot be read', async () => {
    await expect(page(script({ standby: 'fails' })).back()).rejects.toBeInstanceOf(BrowserStoreUnreadError);
    await expect(page(script({ standby: 'store-held' })).back()).rejects.toBeInstanceOf(AgentStoreHeldError);
  });

  it('goes on without what cannot be read only when told to, and then copies nothing back', async () => {
    const s: Script = script({ standby: 'fails', goesOnWithoutIt: true });
    const p: Page = page(s);
    expect(await p.back()).toBeNull();
    expect(s.log).toEqual(['installed ImportAccountRecords']);
    expect(p.delays).toEqual([]);
    await expect(page(script({ standby: 'fails', goesOnWithoutIt: true, importRefused: true })).back()).rejects.toBeInstanceOf(HandoverRefusedError);
  });

  it('gives back what can be read, and follows the tab that has it, even when told to go on without it', async () => {
    const s: Script = script({ goesOnWithoutIt: true });
    await page(s).back();
    expect(s.log).toEqual(GIVEN_BACK);
    await expect(page(script({ standby: 'store-held', goesOnWithoutIt: true })).back()).rejects.toBeInstanceOf(AgentStoreHeldError);
  });

  it('lets the store go at once when another tab leads', async () => {
    const s: Script = script();
    const writer: InstalledAgentWriter | null = await page(s).back();
    writer?.letGo();
    expect(writer?.mirroring()).toBe(false);
    expect(s.log.slice(-2)).toEqual(['mirroring stopped', 'close standby']);
  });
});

describe('opening the page’s client', () => {
  type Kept = 'on-the-installed-agent' | 'browser-keeps-them';
  async function opened(modes: readonly ('loopback' | 'worker')[], bringBack: () => Promise<Kept>): Promise<{ log: string[]; result: unknown }> {
    const log: string[] = [];
    let at: number = 0;
    const result: unknown = await openAgentClient<number>({
      choose: async () => ({ client: at, mode: modes[at++] ?? 'worker' }),
      open: async (c: number): Promise<void> => { log.push(`open ${c}`); },
      close: async (c: number): Promise<void> => { log.push(`close ${c}`); },
      bringBack: async (c: number): Promise<Kept> => { log.push(`bring back ${c}`); return bringBack(); },
      probe: async () => 'answers', inPage: async () => { throw new Error('no lease is read here'); },
      clock: { now: (): number => 0, sleep: async (): Promise<void> => undefined },
    }).catch((e: unknown): unknown => e);
    return { log, result };
  }

  it('is the installed agent’s only once the accounts are there', async () => {
    const { log, result } = await opened(['loopback'], async () => 'on-the-installed-agent');
    expect(log).toEqual(['open 0', 'bring back 0']);
    expect(result).toEqual({ client: 0, mode: 'loopback' });
  });

  it('is the in-page agent’s where the browser keeps them, with the other closed first', async () => {
    const { log, result } = await opened(['loopback', 'worker'], async () => 'browser-keeps-them');
    expect(log).toEqual(['open 0', 'bring back 0', 'close 0', 'open 1']);
    expect(result).toEqual({ client: 1, mode: 'worker' });
  });

  it('is nobody’s, and left closed, when what the browser has is unknown', async () => {
    const unread: BrowserStoreUnreadError = new BrowserStoreUnreadError(new Error('no worker'));
    const { log, result } = await opened(['loopback'], async () => { throw unread; });
    expect(log).toEqual(['open 0', 'bring back 0', 'close 0']);
    expect(result).toBe(unread);
  });
});
