/**
 * After a pairing, the pop-up signs in as after a typed sign-in: the attempt first, then a NEW
 * connection with the enrolled key (the pairing's own, older than the attempt, is signed out
 * first), then Describe on it. The real ConsentFlow and freshConnection run; only the agent's wire
 * is doubled (it answers as the Rust agent does: requests/peer/disconnect.rs, requests/connect.rs).
 */
import { describe, expect, it } from 'vitest';
import type { AttemptAnswer, ConsentSignIn, SignInAnswer } from '../consent-backend';
import { consentConnect, disconnectAnswerOf, type ConnectOutcome } from '../consent-agent-wire';
import { ConsentFlow } from '../consent-flow';
import { freshConnection, type AgentLink, type SignInTimeouts } from '../consent-sign-in';
import { readPopupLink, type PopupLink } from '../popup-link';
import { consentView, QUERY_SEARCH, REDIRECT } from './consent-fixtures';
import type { ExternalAppsRequest, ExternalAppsResponse } from '../wire-types';

const SERVER: string = 'wss://acme.work.avarok.net/';
const PAIRED: ConsentSignIn = { username: 'ana.ruiz', joinedCid: 42n, admissionToken: 'tok-1' };
const TIMEOUTS: SignInTimeouts = { connectMs: 1_000, answerMs: 1_000 };
type Fields = Record<string, unknown>;

/** The agent: `held` is whether the pairing's own sign-in left a connection open. */
function agentLink(log: string[], held: boolean): AgentLink {
  let open: boolean = held;
  return {
    exchange: async <T,>(request: Fields, answerOf: (m: unknown) => T | undefined): Promise<T> => {
      const [kind, body] = Object.entries(request)[0] as [string, Fields];
      log.push(kind === 'Connect' ? `Connect:${body.password === null ? 'no-password' : 'password'}:${String(body.admission_token)}` : `${kind}:${String(body.cid)}`);
      const id: unknown = body.request_id;
      let answer: Fields;
      if (kind === 'Disconnect') {
        answer = open ? { DisconnectNotification: { cid: body.cid, request_id: id } } : { PeerDisconnectFailure: { cid: body.cid, message: 'not found', request_id: id } };
        open = false;
      } else {
        answer = open ? { SessionAlreadyActive: { cid: 42n, request_id: id } } : { ConnectSuccess: { cid: 42n, request_id: id, resume_valid_until_utc: null } };
      }
      const read: T | undefined = answerOf(answer);
      if (read === undefined) throw new Error(`the answer to ${kind} was not read`);
      return read;
    },
  };
}

function flowOver(log: string[], held: boolean): ConsentFlow {
  const link: PopupLink = readPopupLink(QUERY_SEARCH);
  const agent: AgentLink = agentLink(log, held);
  let cid: bigint | null = null;
  return new ConsentFlow(link, {
    backend: {
      attempts: { open: async (): Promise<AttemptAnswer> => { log.push('attempt'); return { ok: true, attempt: 'att-1' }; } },
      session: {
        pairingPort: { send: async (): Promise<void> => undefined, listen: (): (() => void) => (): void => undefined },
        signIn: async (credentials: ConsentSignIn): Promise<SignInAnswer> => {
          const outcome: ConnectOutcome = await freshConnection(agent, 'req-1', SERVER, credentials, TIMEOUTS);
          if (!outcome.ok) return outcome;
          cid = outcome.cid;
          return { ok: true };
        },
        ask: async (request: ExternalAppsRequest): Promise<ExternalAppsResponse> => {
          log.push(`${Object.keys(request)[0]}@${String(cid)}`);
          return { Described: { view: consentView({ redirect_uri: REDIRECT }) } };
        },
        end: async (): Promise<void> => { log.push('end'); },
      },
    },
    channel: null,
    navigate: (): void => undefined,
    finished: (): void => undefined,
  });
}

describe('signing in after a pairing', () => {
  it('opens the attempt, signs out the pairing\'s connection, connects anew with the key, then describes on it', async () => {
    const log: string[] = [];
    const flow: ConsentFlow = flowOver(log, true);
    await flow.signIn(PAIRED);
    expect(log).toEqual(['attempt', 'Disconnect:42', 'Connect:no-password:tok-1', 'Describe@42']);
    expect(flow.current.step).toBe('consent');
  });

  it('connects anew when the pairing\'s own sign-in opened nothing (refused for the check)', async () => {
    const log: string[] = [];
    const flow: ConsentFlow = flowOver(log, false);
    await flow.signIn(PAIRED);
    expect(log).toEqual(['attempt', 'Disconnect:42', 'Connect:no-password:tok-1', 'Describe@42']);
  });

  it('a typed sign-in signs nothing out first', async () => {
    const log: string[] = [];
    await freshConnection(agentLink(log, false), 'req-1', SERVER, { username: 'ana', password: 'pw', passkey: false, admissionToken: null }, TIMEOUTS);
    expect(log).toEqual(['Connect:password:null']);
  });
});

describe('the wire', () => {
  it('offers the enrolled key alone, with this attempt\'s check token, and asks to keep nothing', () => {
    const { Connect } = consentConnect('req-1', SERVER, PAIRED);
    expect(Connect).toMatchObject({
      username: 'ana.ruiz', server_address: SERVER, password: null, security_key: false, admission_token: 'tok-1',
      resume_lifetime_s: null, connect_mode: { Standard: { force_login: true } },
    });
  });

  it('reads only its own Disconnect\'s answer', () => {
    expect(disconnectAnswerOf({ DisconnectNotification: { request_id: 'd1', cid: 42n } }, 'd1')).toBe('ended');
    expect(disconnectAnswerOf({ PeerDisconnectFailure: { request_id: 'd1', cid: 42n } }, 'd1')).toBe('not-ended');
    expect(disconnectAnswerOf({ DisconnectNotification: { request_id: 'other', cid: 42n } }, 'd1')).toBeUndefined();
    expect(disconnectAnswerOf({ ConnectSuccess: { request_id: 'd1' } }, 'd1')).toBeUndefined();
  });
});
