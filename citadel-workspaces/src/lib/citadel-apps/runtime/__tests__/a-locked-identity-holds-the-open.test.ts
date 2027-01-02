/**
 * An app's `SessionOpen` while the agent holds the member's identity locked: the call is held, the
 * place is told, and the open is asked again until the agent answers something else. The app hears
 * only that. The production dispatcher, session port and gate; the agent is the only fake.
 */
import { describe, expect, it } from 'vitest';
import { decodeCbor, encodeCbor, type Decoded } from '../../host/cbor';
import type { Capability } from '../../host/capabilities';
import { Dispatcher, type DispatchOutcome } from '../../host/dispatch';
import { IhttpRouter } from '../../host/ihttp-router';
import { directInvoker } from '../../host/invoker';
import { STANDARD_HOST_POLICY } from '../../host/limits';
import { ManualClock } from '../../host/__tests__/fakes';
import type { Json } from '../agent-link';
import { agentSessionPort, type OwnedSessionPort } from '../agent-session-port';
import { IdentityGate } from '../identity-gate';
import { bodyOf, FakeAgent, variantName } from './fake-agent';

const SESSION_OPEN: number = 1;

interface Rig { agent: FakeAgent; gate: IdentityGate; clock: ManualClock; port: OwnedSessionPort; open: () => Promise<unknown>; opens: () => number }

/** An agent that says `reason()` to an open, or connects it when that is null. */
function rig(reason: () => string | null): Rig {
  const agent: FakeAgent = new FakeAgent((r: Json): unknown[] => {
    if (variantName(r) !== 'AppSessionOpen') return [];
    const b: Json = bodyOf(r);
    const why: string | null = reason();
    return [why === null
      ? { AppSessionState: { cid: b.cid, request_id: b.request_id, install_id: b.install_id, session: 7, server_cid: 900n, state: 'connected' } }
      : { AppSessionFailure: { cid: b.cid, request_id: b.request_id, install_id: b.install_id, reason: why } }];
  });
  const gate: IdentityGate = new IdentityGate();
  const clock: ManualClock = new ManualClock();
  const port: OwnedSessionPort = agentSessionPort(agent, {
    cid: 42n, appId: 'work.synchronized.app', installId: 'inst-1', actingUsername: 'alice',
    grant: { servers: ['synchronized.work'], limits: { max_msg_bytes: 8, max_msgs_per_s: 2 } },
    timeoutMs: 200, nowMs: (): number => 0, report: (): void => undefined, identity: gate,
  });
  const d: Dispatcher = new Dispatcher({
    granted: new Set<Capability>(['citadel.session']), policy: STANDARD_HOST_POLICY, clock, invoker: directInvoker({ session: port }),
    router: new IhttpRouter('work.synchronized.app', STANDARD_HOST_POLICY.ihttp, null), pageUrl: 'https://work.avarok.net/', routerActions: (): void => {}, topics: null,
  });
  const open = async (): Promise<unknown> => {
    const outcome: DispatchOutcome = d.call('session', SESSION_OPEN, encodeCbor({ server: 'synchronized.work' }));
    const decoded: Decoded = decodeCbor('now' in outcome ? outcome.now : await outcome.later);
    if (!decoded.ok) throw new Error('reply is not CBOR');
    return decoded.value;
  };
  return { agent, gate, clock, port, open, opens: () => agent.sent.filter((r: Json) => variantName(r) === 'AppSessionOpen').length };
}
const settle = (): Promise<void> => new Promise((resolve: () => void): void => { setTimeout(resolve, 5); });
const CONNECTED: unknown = { ok: { session: 7, cid: 900, state: 'connected' } };

describe('an open refused because the identity is locked', () => {
  it('is held, however long, and answered `connected` once the identity is open (control: answer the refusal → red)', async () => {
    let locked: boolean = true;
    const r: Rig = rig(() => (locked ? 'identity_locked' : null));
    let answered: unknown = null;
    const opening: Promise<void> = r.open().then((a: unknown): void => { answered = a; });
    await settle();
    expect(r.gate.snapshot()).toBe('locked');
    r.clock.advance(60 * 60_000);
    await settle();
    expect(answered).toBeNull();
    locked = false;
    r.gate.again();
    await opening;
    expect(answered).toEqual(CONNECTED);
    expect(r.gate.snapshot()).toBe('open');
  });

  it('is held as well while the account has chosen no identity, and names the account (control: hold `identity_locked` alone → red)', async () => {
    const answers: (string | null)[] = ['identity_not_linked', null];
    const r: Rig = rig(() => answers.shift() ?? null);
    const opening: Promise<unknown> = r.open();
    await settle();
    expect([r.gate.snapshot(), r.gate.account()]).toEqual(['locked', 42n]);
    r.gate.again();
    expect(await opening).toEqual(CONNECTED);
  });

  it('asked again while it is still locked stays held, and asks the agent once each time', async () => {
    const r: Rig = rig(() => 'identity_locked');
    void r.open();
    await settle();
    r.gate.again();
    await settle();
    expect(r.gate.snapshot()).toBe('locked');
    expect(r.opens()).toBe(2);
  });

  it('is told anything else the agent says once unlocked, so the app can fall back', async () => {
    const answers: (string | null)[] = ['identity_locked', 'no_identity'];
    const r: Rig = rig(() => answers.shift() ?? null);
    const opening: Promise<unknown> = r.open();
    await settle();
    r.gate.again();
    expect(await opening).toEqual({ refused: { unavailable: 'no_identity' } });
    expect(r.gate.snapshot()).toBe('open');
  });

  it('ends with the instance: the agent is not asked again and no session is left behind', async () => {
    const r: Rig = rig(() => 'identity_locked');
    const opening: Promise<unknown> = r.open();
    await settle();
    r.port.closeAll();
    expect(await opening).toEqual({ refused: { unavailable: 'identity_locked' } });
    expect(r.gate.snapshot()).toBe('open');
    r.gate.again();
    await settle();
    expect(r.opens()).toBe(1);
  });
});
