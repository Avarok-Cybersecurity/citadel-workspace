/**
 * The sessions this page signed in on the installed agent, kept for when that agent restarts. It
 * has them in memory alone (citadel-internal-service docs/AGENT-HANDOVER.md §5), and the browser's
 * own agent has a copy only where it ever ran and has no other account under the same number. So
 * the page asks for each session as it is signed in, seals it (sealed-secret.ts) and gives it back
 * to an agent that no longer holds it. The agent takes one only where it has the account and the
 * session did not end there, and the server judges the credential in it.
 *
 * One step at a time: a refresh never reads the agent while sessions are on their way back to it.
 *
 * Pure over its store, agent and clock (SBIO); websocket/page-sessions-wiring.ts hands in the page's.
 */
import { exportKeptSessions, type AccountRecord, type AccountRecords, type HandoverPort } from 'citadel-internal-service-wasm-client';
import type { Clock } from './installed-agent-writer';
import { giveSessions, movedSessions, sessionsOf, type KeptSessionsBack, type KeptSessionsGiven } from './kept-sessions-back';

/** What the page keeps, whole: sealed in the browser. */
export interface SessionsKept {
  load(): Promise<readonly AccountRecord[]>;
  /** With none left, nothing is kept. */
  save(records: readonly AccountRecord[]): Promise<void>;
}

export interface PageSessionsDeps {
  readonly kept: SessionsKept;
  /** The installed agent through the page's client, whichever socket that is now. */
  readonly installed: HandoverPort;
  readonly leaseTtlMs: bigint;
  readonly signInWithinMs: number;
  readonly clock: Clock;
  onBack(back: KeptSessionsBack): void;
  /** The sessions could not be asked for or kept: an older agent lends none. */
  onNotKept(error: unknown): void;
}

export interface PageSessions {
  /** The page is on the installed agent, again or for the first time: gives back what that lacks. */
  bound(): void;
  /** It left it. */
  left(): void;
  /** An account was signed in to or out of in any window of this browser. */
  changed(): Promise<void>;
  /** The giving back under way, or the next one while the agent is away. */
  back(): Promise<KeptSessionsBack>;
  /** The one under way, or null. */
  returning(): Promise<KeptSessionsBack> | null;
}

const cidOf = (record: AccountRecord): bigint | undefined => movedSessions([record.key])[0];

export function keepPageSessions(deps: PageSessionsDeps): PageSessions {
  let last: Promise<unknown> = Promise.resolve();
  let giving: Promise<KeptSessionsBack> | null = null;
  let isBound: boolean = false;
  const waiting: Array<(back: Promise<KeptSessionsBack>) => void> = [];
  // Given back and not signed in yet when the wait ended: the server may still answer.
  let late: readonly bigint[] = [];

  const inTurn = <T>(step: () => Promise<T>): Promise<T> => {
    const done: Promise<T> = last.then(step, step);
    last = done.catch((): void => undefined);
    return done;
  };

  const giveMissing = async (): Promise<KeptSessionsBack> => {
    const kept: readonly AccountRecord[] = await deps.kept.load();
    if (kept.length === 0) return { kind: 'no-browser-copy' };
    const { live } = await sessionsOf(deps.installed);
    const records: AccountRecord[] = kept.filter((r: AccountRecord): boolean => !live.has(cidOf(r) ?? -1n));
    if (records.length === 0) return { kind: 'no-browser-copy' };
    const given: KeptSessionsGiven = await giveSessions({ lease: null, records }, deps.installed, deps.leaseTtlMs, deps.clock, deps.signInWithinMs);
    late = given.back.settled.late;
    // What the agent did not take ended there, and what the server refused signs nobody in.
    const over: ReadonlySet<bigint> = new Set<bigint>(records.map((r: AccountRecord): bigint => cidOf(r) ?? -1n)
      .filter((cid: bigint): boolean => !given.back.settled.held.includes(cid) && !late.includes(cid)));
    if (over.size > 0) await deps.kept.save(kept.filter((r: AccountRecord): boolean => !over.has(cidOf(r) ?? -1n)));
    return given.back;
  };

  const give = (): Promise<KeptSessionsBack> => {
    if (giving !== null) return giving;
    giving = inTurn(giveMissing).catch((error: unknown): KeptSessionsBack => ({ kind: 'failed', error })).then((back: KeptSessionsBack): KeptSessionsBack => {
      giving = null;
      deps.onBack(back);
      return back;
    });
    return giving;
  };

  const refresh = async (): Promise<void> => {
    if (!isBound) return;
    const lent: AccountRecords = await exportKeptSessions(deps.installed);
    const { live } = await sessionsOf(deps.installed);
    const fresh: AccountRecord[] = lent.records.filter((r: AccountRecord): boolean => cidOf(r) !== undefined && r.bytes !== null);
    const renewed: ReadonlySet<bigint | undefined> = new Set(fresh.map(cidOf));
    const before: readonly AccountRecord[] = await deps.kept.load();
    const stays = (r: AccountRecord): boolean => {
      const cid: bigint = cidOf(r) ?? -1n;
      return !renewed.has(cid) && (live.has(cid) || late.includes(cid));
    };
    await deps.kept.save([...before.filter(stays), ...fresh]);
  };

  return {
    bound: (): void => {
      if (isBound) return;
      isBound = true;
      const back: Promise<KeptSessionsBack> = give();
      waiting.splice(0).forEach((wake): void => wake(back));
    },
    left: (): void => { isBound = false; },
    changed: (): Promise<void> => inTurn(refresh).catch((error: unknown): void => deps.onNotKept(error)),
    back: (): Promise<KeptSessionsBack> => giving ?? (isBound ? give() : new Promise<KeptSessionsBack>((resolve): void => { waiting.push(resolve); })),
    returning: (): Promise<KeptSessionsBack> | null => giving,
  };
}
