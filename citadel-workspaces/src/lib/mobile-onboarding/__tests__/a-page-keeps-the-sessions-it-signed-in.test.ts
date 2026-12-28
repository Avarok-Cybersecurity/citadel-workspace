/**
 * The installed agent keeps sessions in memory alone. A browser that never ran its own agent, or
 * has another account under the same number there, has no other copy of one: the page keeps what it
 * signed in and gives it back to an agent that restarted. The agent is scripted; the library's
 * export and import run for real over it.
 */
import { describe, expect, it } from 'vitest';
import type { AccountRecord, HandoverPort, InternalServiceRequest, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { KeptSessionsBack } from '../kept-sessions-back';
import { together } from '../kept-sessions-together';
import { keepPageSessions, type PageSessions } from '../page-sessions';

const ALICE: bigint = 7n;
const BOB: bigint = 9n;
const session = (cid: bigint, byte: number): AccountRecord => ({ key: { KeptSession: { cid } }, generation: { lease: 0n, seq: 1n }, bytes: new Uint8Array([byte]) });

class Agent implements HandoverPort {
  held: Map<bigint, AccountRecord> = new Map();
  /** Whose sessions the page's connection signed in to. */
  shown: Set<bigint> = new Set();
  ended: Set<bigint> = new Set();
  lends: boolean = true;
  imports: AccountRecord[][] = [];
  neverSignsIn: boolean = false;

  signIn(cid: bigint, byte: number): void { this.held.set(cid, session(cid, byte)); this.shown.add(cid); }
  signOut(cid: bigint): void { this.held.delete(cid); this.ended.add(cid); }
  restarts(): void { this.held = new Map(); this.shown = new Set(); }

  async request(r: InternalServiceRequest): Promise<InternalServiceResponse> {
    if ('ExportAccountRecords' in r) {
      expect(r.ExportAccountRecords.only_kept_sessions).toBe(true);
      expect(r.ExportAccountRecords.renew_lease_for_ms).toBeNull();
      if (!this.lends) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'lends only', request_id: null, detail: 'LendsOnly' } } as unknown as InternalServiceResponse;
      return { AccountRecordsExported: { cid: 0n, request_id: null, records: { lease: null, records: [...this.held.values()].filter((s) => this.shown.has((s.key as { KeptSession: { cid: bigint } }).KeptSession.cid)) } } };
    }
    if ('ImportAccountRecords' in r) {
      const given: AccountRecord[] = r.ImportAccountRecords.records.records;
      this.imports.push(given);
      const cid = (s: AccountRecord): bigint => (s.key as { KeptSession: { cid: bigint } }).KeptSession.cid;
      const taken: AccountRecord[] = given.filter((s) => !this.held.has(cid(s)) && !this.ended.has(cid(s)));
      if (!this.neverSignsIn) taken.forEach((s) => this.held.set(cid(s), s));
      return { AccountRecordsImported: { cid: 0n, request_id: null, lease: { holder: 'InstalledAgent', generation: 1n, expires_at_ms: 1n }, written: taken.map((s) => s.key) } };
    }
    if ('GetSessions' in r) return { GetSessionsResponse: { cid: 0n, sessions: [...this.held.keys()].map((cid) => ({ cid })), signed_out: [], request_id: null } } as unknown as InternalServiceResponse;
    throw new Error(`unscripted ${Object.keys(r)[0]}`);
  }
}

interface Page { readonly agent: Agent; readonly sessions: PageSessions; stored(): readonly AccountRecord[]; readonly errors: unknown[]; reload(): Page }

function page(agent: Agent = new Agent(), store: { records: readonly AccountRecord[] } = { records: [] }): Page {
  let now: number = 0;
  const errors: unknown[] = [];
  const sessions: PageSessions = keepPageSessions({
    kept: { load: async () => store.records, save: async (records) => { store.records = records; } },
    installed: agent, leaseTtlMs: 30_000n, signInWithinMs: 1_000,
    clock: { now: () => now, sleep: async (ms: number) => { now += ms; } },
    onBack: (back) => { if (back.kind === 'failed') errors.push(back.error); },
    onNotKept: (error) => { errors.push(error); },
  });
  return { agent, sessions, stored: () => store.records, errors, reload: () => page(agent, store) };
}

async function signedIn(p: Page, cid: bigint, byte: number): Promise<void> {
  p.agent.signIn(cid, byte);
  await p.sessions.changed();
}

describe('the sessions a page signed in', () => {
  it('go back to an agent that restarted, also from a page that was reloaded', async () => {
    const p: Page = page();
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    const later: Page = p.reload();
    later.agent.restarts();
    later.sessions.bound();
    expect(later.sessions.returning()).not.toBeNull();
    expect(await later.sessions.back()).toEqual({ kind: 'given-back', given: [ALICE], settled: { held: [ALICE], signedOut: [], late: [] } });
    expect(later.sessions.returning()).toBeNull();
    expect([...later.agent.held.keys()]).toEqual([ALICE]);
    expect(later.errors).toEqual([]);
  });

  it('are not given to an agent that still has them', async () => {
    const p: Page = page();
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    p.sessions.left();
    p.sessions.bound();
    expect(await p.sessions.back()).toEqual({ kind: 'no-browser-copy' });
    expect(p.agent.imports).toEqual([]);
  });

  it('stay kept when a reloaded page signs in to another, and are replaced by a later sign-in', async () => {
    const p: Page = page();
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    p.agent.shown = new Set();
    await signedIn(p, BOB, 2);
    expect(p.stored()).toEqual([session(ALICE, 1), session(BOB, 2)]);
    await signedIn(p, ALICE, 3);
    expect(p.stored()).toEqual([session(ALICE, 3), session(BOB, 2)]);
  });

  it('are forgotten once signed out here, and one that ended elsewhere is not brought back', async () => {
    const p: Page = page();
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    await signedIn(p, BOB, 2);
    p.agent.signOut(ALICE);
    await p.sessions.changed();
    expect(p.stored()).toEqual([session(BOB, 2)]);
    p.agent.signOut(BOB);
    p.agent.restarts();
    p.sessions.left();
    p.sessions.bound();
    await p.sessions.back();
    expect([...p.agent.held.keys()]).toEqual([]);
    expect(p.stored()).toEqual([]);
  });

  it('stay kept while their server has not answered yet', async () => {
    const p: Page = page();
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    p.agent.restarts();
    p.agent.neverSignsIn = true;
    p.sessions.left();
    p.sessions.bound();
    expect(await p.sessions.back()).toMatchObject({ settled: { late: [ALICE] } });
    await p.sessions.changed();
    expect(p.stored()).toEqual([session(ALICE, 1)]);
  });

  it('are waited for by one who asks while the agent is away', async () => {
    const p: Page = page();
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    p.agent.restarts();
    p.sessions.left();
    const asked: Promise<KeptSessionsBack> = p.sessions.back();
    p.sessions.bound();
    expect(await asked).toMatchObject({ given: [ALICE] });
  });

  it('are left where they are by an agent that lends none', async () => {
    const p: Page = page();
    p.agent.lends = false;
    p.sessions.bound();
    await signedIn(p, ALICE, 1);
    expect(p.stored()).toEqual([]);
    expect(p.errors).toHaveLength(1);
  });

  it('count as back when either copy brought them back', () => {
    const settled = (held: bigint[], signedOut: bigint[]): KeptSessionsBack => ({ kind: 'given-back', given: [ALICE], settled: { held, signedOut, late: [] } });
    expect(together(settled([], [ALICE]), settled([ALICE], []))).toEqual(settled([ALICE], []));
    expect(together({ kind: 'no-browser-copy' }, settled([ALICE], []))).toEqual(settled([ALICE], []));
    expect(together(settled([ALICE], []), { kind: 'failed', error: 'x' })).toEqual({ kind: 'failed', error: 'x' });
  });
});
