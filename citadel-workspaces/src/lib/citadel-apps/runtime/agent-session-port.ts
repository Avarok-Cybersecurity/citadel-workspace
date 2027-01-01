/**
 * `citadel.session` (CW-6, citadel-session-abi): an app's C2S session to an external Citadel
 * server, held by the member's local agent under an account the agent owns. The page never dials
 * anything: it asks the agent with `AppSessionOpen` / `AppSessionSend` / `AppSessionClose`, and
 * reads `AppSessionState` / `AppSessionMessage` / `AppSessionFailure` for this member's session
 * and this install only. The rules (host/session-rules.ts) are decided before the agent is asked,
 * so a server outside the manifest is refused with nothing sent.
 *
 * What the agent reports unasked (a state change, a message) reaches the app as AppEvent
 * `session` for a session this instance opened; another instance's, or another install's, never.
 * An open's answer is the open's reply, not an event. Pure over the injected agent and clock.
 *
 * An open the agent refuses because the member's identity is locked is held, not answered: it waits
 * in the place's gate (identity-gate.ts) and is asked again once the identity may be open.
 */
import type { OpArgs, OpReplies } from '../sdk/generated/AbiConstants';
import type { SessionState } from '../sdk/generated/SessionState';
import type { PortAnswer, Refused, SessionArrival, SessionPort } from '../host/ports';
import { SessionRules, type OpenDecision, type SessionGrant } from '../host/session-rules';
import type { IdentityGate } from './identity-gate';
import { agentAsk, type AgentLink, type AgentOutcome, type Json } from './agent-link';
import { closeRequest, openRequest, IDENTITY_LOCKED, IDENTITY_NOT_LINKED, readSessionWire, sendRequest, type SessionTarget, type SessionWire } from './agent-session-wire';

export interface SessionDeps extends SessionTarget {
  readonly grant: SessionGrant;
  /** How long the agent may take to answer an open (it may register and sign in first) or a close. */
  readonly timeoutMs: number;
  readonly nowMs: () => number;
  /** Where an open waits while the member's identity is locked. */
  readonly identity: IdentityGate;
  /** An agent refusal no call is waiting on (a send that failed after it was handed over). */
  readonly report: (what: string, detail: unknown) => void;
}

/** A session port with what its instance's end needs: close every session it still holds. */
export type OwnedSessionPort = SessionPort & { readonly closeAll: () => void };

const NO_AGENT: PortAnswer<never> = { refused: { unavailable: 'agent' } };

/** How often a session another window is still connecting is asked about. */
const CONNECTING_ASK_MS: number = 1000;

/** An unlock answers either: it opens the identity, for this account. */
const isLocked = (r: Refused): boolean =>
  typeof r === 'object' && 'unavailable' in r && (r.unavailable === IDENTITY_LOCKED || r.unavailable === IDENTITY_NOT_LINKED);

type Answer = Extract<SessionWire, { kind: 'state' | 'failure' }>;

export function agentSessionPort(link: AgentLink, d: SessionDeps): OwnedSessionPort {
  const rules: SessionRules = new SessionRules(d.grant);
  const listeners: Set<(a: SessionArrival) => void> = new Set<(a: SessionArrival) => void>();
  /** Opens in flight, by server: a second open of one waits for the first. */
  const dialing: Map<string, Promise<PortAnswer<SessionState>>> = new Map<string, Promise<PortAnswer<SessionState>>>();
  /** Requests whose answer a call is waiting on: their answers are replies, not events. */
  const asked: Set<string> = new Set<string>();
  const emit = (a: SessionArrival): void => { for (const l of [...listeners]) l(a); };

  const stop: () => void = link.listen((message: unknown): void => {
    const w: SessionWire | undefined = readSessionWire(message, d);
    if (w === undefined) return;
    if (w.kind === 'message') {
      if (rules.hears(w.session)) emit({ session: w.session, event: { message: { body: w.body } } });
      return;
    }
    if (w.requestId !== null && asked.has(w.requestId)) return;
    if (w.kind === 'failure') {
      d.report(`[apps] ${d.appId} (install ${d.installId}): the agent refused a session request`, w.refused);
      return;
    }
    if (rules.changed({ session: w.session, cid: w.serverCid, state: w.state })) emit({ session: w.session, event: { state: { state: w.state } } });
  });

  const endSession = (session: number): void => {
    rules.close(session);
    void link.send(closeRequest(d, session)(link.newRequestId())).catch((error: unknown): void => d.report(`[apps] ${d.appId}: closing session ${session} failed`, error));
  };

  const ask = async (build: (requestId: string) => Json): Promise<AgentOutcome<Answer>> => {
    let id: string | null = null;
    const got: AgentOutcome<Answer> = await agentAsk<Answer>(link, (requestId: string): Json => {
      id = requestId;
      asked.add(requestId);
      return build(requestId);
    }, (m: unknown, requestId: string): Answer | undefined => {
      const w: SessionWire | undefined = readSessionWire(m, d);
      return w !== undefined && w.kind !== 'message' && w.requestId === requestId ? w : undefined;
    }, d.timeoutMs);
    if (id !== null) asked.delete(id);
    return got;
  };

  let ended: boolean = false;
  /** The agent's answer to an open that is not "locked", or what it last said once the instance ended. */
  const openUnlocked = async (server: string): Promise<AgentOutcome<Answer>> => {
    for (;;) {
      const got: AgentOutcome<Answer> = await ask(openRequest(d, server));
      if (!got.ok || got.value.kind !== 'failure' || !isLocked(got.value.refused)) {
        d.identity.passed();
        return got;
      }
      if (ended || !(await d.identity.locked(d.cid))) return got;
    }
  };

  /**
   * Another window is still signing this session in, and its answer goes to that window alone, so
   * the agent is asked until it says how that ended.
   */
  const follow = async (server: string, session: number): Promise<void> => {
    for (let left: number = Math.ceil(d.timeoutMs / CONNECTING_ASK_MS); left > 0; left--) {
      await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, CONNECTING_ASK_MS); });
      const held: OpenDecision = rules.open(server);
      if (ended || held.kind !== 'existing' || held.state.state !== 'connecting') return;
      const got: AgentOutcome<Answer> = await ask(openRequest(d, server));
      if (ended) return;
      if (got.ok && got.value.kind === 'state' && got.value.session === session && got.value.state === 'connecting') continue;
      const now: SessionState = got.ok && got.value.kind === 'state' && got.value.session === session
        ? { session, cid: got.value.serverCid, state: got.value.state }
        : { session, cid: 0n, state: { closed: { reason: 'unavailable' } } };
      if (rules.changed(now)) emit({ session, event: { state: { state: now.state } } });
      return;
    }
  };

  const dial = async (server: string): Promise<PortAnswer<SessionState>> => {
    const got: AgentOutcome<Answer> = await openUnlocked(server);
    if (!got.ok) return NO_AGENT;
    if (got.value.kind === 'failure') return { refused: got.value.refused };
    const state: SessionState = { session: got.value.session, cid: got.value.serverCid, state: got.value.state };
    rules.opened(server, state, d.nowMs());
    // The instance ended while the agent was signing in: nothing here will ever close it.
    if (ended) endSession(state.session);
    else if (state.state === 'connecting') void follow(server, state.session);
    return { ok: state };
  };

  return {
    SessionOpen: ({ server }: OpArgs['SessionOpen']): PortAnswer<OpReplies['SessionOpen']> | Promise<PortAnswer<OpReplies['SessionOpen']>> => {
      const decision: OpenDecision = rules.open(server);
      if (decision.kind === 'refused') return { refused: decision.refused };
      if (decision.kind === 'existing') return { ok: decision.state };
      const inFlight: Promise<PortAnswer<SessionState>> | undefined = dialing.get(server);
      if (inFlight !== undefined) return inFlight;
      const opening: Promise<PortAnswer<SessionState>> = dial(server).finally((): void => { dialing.delete(server); });
      dialing.set(server, opening);
      return opening;
    },
    SessionSend: async ({ session, body }: OpArgs['SessionSend']): Promise<PortAnswer<null>> => {
      const refused: Refused | null = rules.send(session, body, d.nowMs());
      if (refused !== null) return { refused };
      // The agent answers a send only when it fails, so the reply is that the agent has it.
      return link.send(sendRequest(d, session, body)(link.newRequestId())).then((): PortAnswer<null> => ({ ok: null }), (): PortAnswer<null> => NO_AGENT);
    },
    SessionClose: async ({ session }: OpArgs['SessionClose']): Promise<PortAnswer<null>> => {
      const refused: Refused | null = rules.close(session);
      if (refused !== null) return { refused };
      const got: AgentOutcome<Answer> = await ask(closeRequest(d, session));
      if (!got.ok) return NO_AGENT;
      return got.value.kind === 'failure' ? { refused: got.value.refused } : { ok: null };
    },
    onEvent: (listener: (a: SessionArrival) => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
    closeAll: (): void => {
      ended = true;
      d.identity.end();
      for (const session of rules.openSessions()) endSession(session);
      listeners.clear();
      stop();
    },
  };
}
