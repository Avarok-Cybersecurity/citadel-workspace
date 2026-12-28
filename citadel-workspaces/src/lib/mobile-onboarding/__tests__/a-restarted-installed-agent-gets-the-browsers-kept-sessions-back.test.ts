/**
 * The installed agent keeps sessions in memory alone, so after it restarts the browser's standby
 * holds the only copy. keepMirrored over scripted agents (the library's export, import and mirror
 * schedule run for real): the copy goes back before any mirror, a caller can wait for it, and what
 * did not come back is said. Stand-ins: the standby (a Web Worker running the agent's WASM, which
 * node cannot host) is a scripted port, and the page's timer and clock are run by hand.
 */
import { describe, expect, it } from 'vitest';
import type { AccountRecord, HandoverPort, InternalServiceRequest, InternalServiceResponse, MirrorTimer, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import { keepMirrored, type Clock, type InstalledAgentWriter } from '../installed-agent-writer';
import { giveKeptSessionsBack, notRestored, type KeptSessionsBack, type KeptSessionsGiven } from '../kept-sessions-back';
import { NO_PROOFS } from './no-proofs';

const ALICE: bigint = 7n;
const BOB: bigint = 9n;
const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 3n, expires_at_ms: 40_000n };
const kept = (cid: bigint, bytes: Uint8Array | null): AccountRecord => ({ key: { KeptSession: { cid } }, generation: { lease: 3n, seq: cid }, bytes });

interface Script {
  readonly log: string[];
  /** What the standby holds. */
  copy: AccountRecord[];
  /** What the agent signs in, and what it reports signed out, once given back. */
  signsIn: bigint[];
  refuses: bigint[];
  giveBackFails: boolean;
  imported: AccountRecord[];
  intents: unknown[];
  /** Whether each export asked for kept sessions alone. */
  sessionsOnly: boolean[];
}
const script = (over: Partial<Script> = {}): Script => ({
  log: [], copy: [kept(ALICE, new Uint8Array([1])), kept(BOB, new Uint8Array([2]))], signsIn: [ALICE, BOB], refuses: [], giveBackFails: false, imported: [], intents: [], sessionsOnly: [], ...over,
});

function port(name: 'standby' | 'installed', s: Script): HandoverPort {
  return {
    request: async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
      s.log.push(`${name} ${Object.keys(r)[0]}`);
      if ('ExportAccountRecords' in r) s.sessionsOnly.push(r.ExportAccountRecords.only_kept_sessions);
      if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: name === 'standby' ? s.copy : [] }, request_id: null } };
      if ('ImportAccountRecords' in r) {
        if (name === 'installed') {
          if (s.giveBackFails) throw new Error('the socket closed');
          s.imported = r.ImportAccountRecords.records.records;
          s.intents.push(r.ImportAccountRecords.lease);
        }
        const written: AccountRecord['key'][] = name === 'installed' ? s.imported.map((rec: AccountRecord) => rec.key) : [];
        return { AccountRecordsImported: { cid: 0n, lease: LEASE, written, request_id: null } };
      }
      if ('GetSessions' in r) {
        const sessions: Array<{ cid: bigint }> = s.signsIn.map((cid: bigint) => ({ cid }));
        const signed_out: Array<{ cid: bigint }> = s.refuses.map((cid: bigint) => ({ cid }));
        return { GetSessionsResponse: { cid: 0n, sessions, signed_out, request_id: null } } as unknown as InternalServiceResponse;
      }
      throw new Error(`unscripted ${Object.keys(r)[0]}`);
    },
  };
}

const clock: Clock = ((): Clock => { let now: number = 0; return { now: (): number => now, sleep: async (ms: number): Promise<void> => { now += ms; } }; })();

interface Page { writer: InstalledAgentWriter; backs: KeptSessionsBack[]; leave(): void; rebind(): void; timer: { due: (() => void) | null } }

function page(s: Script): Page {
  const backs: KeptSessionsBack[] = [];
  const timer: MirrorTimer & { due: (() => void) | null } = {
    due: null,
    set: (run: () => void): unknown => { timer.due = run; return run; },
    clear: (handle: unknown): void => { if (timer.due === handle) timer.due = null; },
  };
  let bound: () => void = (): void => undefined;
  let left: () => void = (): void => undefined;
  const standby: StandbyAgent = { request: port('standby', s).request, close: (): void => { s.log.push('close standby'); } } as unknown as StandbyAgent;
  const writer: InstalledAgentWriter = keepMirrored(port('installed', s), standby, LEASE, 10_000, 'nothing-owed', {
    installedPageValues: async (): Promise<'takes-page-values'> => 'takes-page-values', proofs: NO_PROOFS, onOwnCopiesGiven: (): void => undefined, watchSignIns: (): (() => void) => (): void => undefined,
    leaseTtlMs: 30_000, mirrorEveryMs: 10_000, signInWithinMs: 5_000, clock, timer,
    onMirror: (): void => undefined, onNothingLent: (): void => undefined, mirroringStopped: (): void => undefined,
    onKeptSessionsBack: (back: KeptSessionsBack): void => { backs.push(back); },
    onLeaseRecovered: (): void => undefined,
    watchBinding: (b: () => void, l: () => void): (() => void) => { bound = b; left = l; return (): void => undefined; },
    notSignedIn: (): void => undefined,
  });
  return { writer, backs, timer, leave: (): void => left(), rebind: (): void => bound() };
}

describe('the installed agent, back from a restart', () => {
  it('gets only the kept sessions the standby holds, and the page learns it holds them again', async () => {
    const s: Script = script({ copy: [kept(ALICE, new Uint8Array([1])), kept(BOB, null), { key: 'Identity', generation: { lease: 3n, seq: 1n }, bytes: new Uint8Array([3]) }] });
    const p: Page = page(s);
    p.leave();
    p.rebind();
    expect(await p.writer.keptSessionsBack()).toEqual({ kind: 'given-back', given: [ALICE], settled: { held: [ALICE], signedOut: [], late: [] } });
    expect(s.imported.map((r: AccountRecord) => r.key)).toEqual([{ KeptSession: { cid: ALICE } }]);
    expect(p.backs).toHaveLength(1);
  });

  it('is waited for by a caller who asks while it is away', async () => {
    const s: Script = script();
    const p: Page = page(s);
    p.leave();
    s.log.length = 0;
    const asked: Promise<KeptSessionsBack> = p.writer.keptSessionsBack();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.log).toEqual([]);
    p.rebind();
    expect((await asked).kind).toBe('given-back');
    expect(p.writer.returning()).toBeNull();
  });

  it('says which sessions it could not sign in again', async () => {
    const s: Script = script({ signsIn: [ALICE], refuses: [BOB] });
    const p: Page = page(s);
    p.leave();
    p.rebind();
    const back: KeptSessionsBack = await p.writer.keptSessionsBack();
    expect(notRestored(back)).toEqual([BOB]);
  });

  it('reports a giving back that failed, and goes on mirroring', async () => {
    const s: Script = script({ giveBackFails: true });
    const p: Page = page(s);
    p.leave();
    p.rebind();
    expect((await p.writer.keptSessionsBack()).kind).toBe('failed');
    expect(p.writer.mirroring()).toBe(true);
  });

  it('owes nothing once this tab lets the store go', async () => {
    const p: Page = page(script());
    p.leave();
    const asked: Promise<KeptSessionsBack> = p.writer.keptSessionsBack();
    p.writer.letGo();
    expect(await asked).toEqual({ kind: 'no-browser-copy' });
    expect(p.writer.returning()).toBeNull();
  });
});

describe('giving the kept sessions back', () => {
  it('asks the agent nothing where the standby holds none', async () => {
    const s: Script = script({ copy: [kept(ALICE, null)] });
    const given: KeptSessionsGiven = await giveKeptSessionsBack(port('standby', s), port('installed', s), 30_000n, clock, 5_000);
    expect(given.lease).toBeNull();
    expect(s.log).toEqual(['standby ExportAccountRecords']);
  });

  it('gives the agent nothing but kept sessions: the browser\'s copy of an account file never goes back this way', async () => {
    // The standby also holds each account's file (credentials, the peer list, the signing key) and
    // other records, mirrored up to ten seconds before the restart. The agent's own are on its disk
    // and newer; sent under the lease this hand-back takes, the browser's would replace them.
    const others: AccountRecord[] = [
      { key: { Account: { cid: ALICE } }, generation: { lease: 3n, seq: 100n }, bytes: new Uint8Array([9]) },
      { key: { MailboxKey: { cid: ALICE } }, generation: { lease: 3n, seq: 101n }, bytes: new Uint8Array([9]) },
      { key: 'PeerPins', generation: { lease: 3n, seq: 102n }, bytes: new Uint8Array([9]) },
    ];
    const s: Script = script({ copy: [...others, kept(ALICE, new Uint8Array([1]))] });
    await giveKeptSessionsBack(port('standby', s), port('installed', s), 30_000n, clock, 5_000);
    expect(s.imported.map((r: AccountRecord) => r.key)).toEqual([{ KeptSession: { cid: ALICE } }]);
    // Asked of the standby alone, which then compares no other record it holds.
    expect(s.sessionsOnly).toEqual([true]);
  });

  it('takes a lease above the one the standby follows, and waits only for what the agent took', async () => {
    const s: Script = script({ signsIn: [] });
    const given: KeptSessionsGiven = await giveKeptSessionsBack(port('standby', s), port('installed', s), 30_000n, clock, 1_000);
    expect(given.lease).toEqual(LEASE);
    expect(s.intents).toEqual([{ TakeLease: { ttl_ms: 30_000n } }]);
    expect(given.back.settled).toEqual({ held: [], signedOut: [], late: [ALICE, BOB] });
  });
});
