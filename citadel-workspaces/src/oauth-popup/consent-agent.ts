/**
 * The real `ConsentSession` (consent-backend.ts): the pop-up's own in-page agent, run IN MEMORY
 * (no OPFS, no IndexedDB, so it loads no account and keeps nothing), signed in afresh with the
 * person's credentials and never granted a resume credential (consent-agent-wire.ts). Its one
 * connection carries the ExternalApps requests and is signed out when the pop-up is done; signed
 * in with a pairing's key, it first withdraws that device (consent-withdraw.ts). `warn` hears a
 * withdrawal that failed.
 */
import { createInPageAgent, type AgentTransport, type InPageAgent, type InternalServiceRequest, type InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import { decodeWorkspacePayload, WorkspaceClient } from 'citadel-workspace-client-ts';
import { eventEmitter } from '@/lib/event-emitter';
import { inPageAgentSettings } from '@/lib/mobile-onboarding/in-page-agent';
import { inPageAgentBrowser } from '@/lib/mobile-onboarding/make-in-page-agent';
import { createBrowserAuthenticator, readClientCapabilities } from '@/lib/passkey/browser-authenticator';
import { RP_NAME } from '@/lib/passkey/rp-id';
import { answerKeyChallenge, type KeyAnswerDeps } from '@/lib/sign-in/key-answer';
import { challengeIn } from '@/lib/sign-in/challenge-watch';
import type { SecurityKeyChallengeNotification } from '@/lib/sign-in/types';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { isDeviceKeySignIn, type ConsentSession, type ConsentSignIn, type SignInAnswer } from './consent-backend';
import { externalAppsAnswerOf, type ConnectOutcome } from './consent-agent-wire';
import { freshConnection, type AgentLink } from './consent-sign-in';
import { connectionToEnd, signOutWindow, WITHDRAW_TIMEOUT_MS } from './consent-withdraw';
import type { ExternalAppsRequest, ExternalAppsResponse } from './wire-types';

/** A password hash on a phone, or a passkey's touch, fits well inside this. */
export const CONSENT_CONNECT_TIMEOUT_MS: number = 90_000;
/** The kernel answers an ExternalApps request at once; this bounds a dead connection. */
export const CONSENT_ANSWER_TIMEOUT_MS: number = 15_000;

/** No browser store: the probe finds none, so the agent runs in memory (InPageAgentSettings). */
const NO_BROWSER_STORE: { readonly storage: undefined; readonly indexedDb: undefined } = { storage: undefined, indexedDb: undefined };

async function memoryOnlyAgent(): Promise<InPageAgent> {
  const agent: InPageAgent = await createInPageAgent({
    ...inPageAgentSettings({ ...inPageAgentBrowser(), browser: NO_BROWSER_STORE }),
    withoutDurableStore: 'run_in_memory',
    // The pop-up opens no peer connection: every message goes to the workspace.
    rtcPageHost: null,
  });
  if (agent.durable || agent.agent.backend.kind !== 'in_memory') throw new Error('the consent pop-up\'s agent must run in memory');
  return agent;
}

async function openClient(): Promise<WorkspaceClient> {
  const agent: InPageAgent = await memoryOnlyAgent();
  const { createWorkerTransport } = await import('citadel-internal-service-wasm-client/worker-transport');
  const transport: AgentTransport = createWorkerTransport({
    kind: 'worker', createWorker: agent.createWorker, agent: agent.agent, readyTimeoutMs: agent.readyTimeoutMs,
    rtcPageHost: agent.rtcPageHost, networkSignals: agent.networkSignals, liveness: agent.liveness,
  });
  // Every message also goes to the page's bus, where the passkey answer (key-answer.ts) waits.
  const client: WorkspaceClient = new WorkspaceClient({
    transport,
    messageHandler: (message: InternalServiceResponse): void => { eventEmitter.emit('websocket-message', message); },
  });
  await client.init();
  return client;
}

/** The pop-up's session, which also hears of a pairing's own sign-in so a window closed before its consent sign-in still withdraws. */
export interface ConsentAgentSession extends ConsentSession {
  paired(joinedCid: bigint): void;
}

export function consentAgentSession(serverAddress: string, warn: (message: string) => void): ConsentAgentSession {
  let client: Promise<WorkspaceClient> | null = null;
  let cid: bigint | null = null;
  let pairedDevice: boolean = false;
  let pairingSession: bigint | null = null;
  const opened = (): Promise<WorkspaceClient> => { client ??= openClient(); return client; };
  const send = async (request: Record<string, unknown>): Promise<void> => (await opened()).sendDirectToInternalService(request as InternalServiceRequest);

  const link = (c: WorkspaceClient): AgentLink => ({
    exchange: async <T,>(request: Record<string, unknown>, answerOf: (m: unknown) => T | undefined, timeoutMs: number): Promise<T> => {
      const answer: Promise<T> = c.nextResponse((m: InternalServiceResponse) => answerOf(m), timeoutMs);
      await c.sendDirectToInternalService(request as InternalServiceRequest);
      return answer;
    },
  });
  // Every message reaches the page's bus (openClient), so a pairing hears the agent from the first.
  const pairingPort: AgentPort = { send, listen: (handler: (message: unknown) => void): (() => void) => eventEmitter.on('websocket-message', handler) };

  return {
    pairingPort,

    paired(joinedCid: bigint): void {
      pairingSession = joinedCid;
    },

    async signIn(credentials: ConsentSignIn): Promise<SignInAnswer> {
      if (cid !== null) return { ok: false, error: new Error('This window is already signed in; reload it to start again.') };
      const c: WorkspaceClient = await opened();
      const requestId: string = crypto.randomUUID();
      const passkey: boolean = !isDeviceKeySignIn(credentials) && credentials.passkey;
      const stopAnswering: () => void = passkey ? answerChallengesFor(requestId, send) : (): void => undefined;
      try {
        const answer: ConnectOutcome = await freshConnection(link(c), requestId, serverAddress, credentials, { connectMs: CONSENT_CONNECT_TIMEOUT_MS, answerMs: CONSENT_ANSWER_TIMEOUT_MS });
        if (!answer.ok) return { ok: false, error: answer.error };
        cid = answer.cid;
        pairedDevice = isDeviceKeySignIn(credentials);
        return { ok: true };
      } finally {
        stopAnswering();
        // freshConnection signed the pairing's connection out, whatever the Connect after it said.
        if (isDeviceKeySignIn(credentials)) pairingSession = null;
      }
    },

    async ask(request: ExternalAppsRequest): Promise<ExternalAppsResponse> {
      if (cid === null) throw new Error('the consent pop-up asked the workspace before signing in');
      const c: WorkspaceClient = await opened();
      const answer: Promise<ExternalAppsResponse> = c.nextResponse((m: InternalServiceResponse) => externalAppsIn(m, cid), CONSENT_ANSWER_TIMEOUT_MS);
      await c.sendWorkspaceRequest(cid, { ExternalApps: request });
      return answer;
    },

    async end(): Promise<void> {
      if (client === null) return;
      const c: WorkspaceClient = await client;
      client = null;
      const ending: { readonly cid: bigint; readonly pairedDevice: boolean } | null = connectionToEnd({ signedIn: cid, pairedDevice, pairingSession });
      if (ending !== null) {
        const disconnect = (): Promise<void> => c.sendDirectToInternalService({ Disconnect: { request_id: crypto.randomUUID(), cid: ending.cid } }).catch((): void => undefined);
        await signOutWindow(link(c), ending.cid, ending.pairedDevice, disconnect, warn, WITHDRAW_TIMEOUT_MS);
      }
      cid = null;
      pairedDevice = false;
      pairingSession = null;
      await c.close();
    },
  };
}

type ServerNotification = { cid?: unknown; peer_cid?: unknown; message?: unknown };

/** The workspace's ExternalApps answer to this connection, from a raw MessageNotification. */
function externalAppsIn(message: InternalServiceResponse, cid: bigint | null): ExternalAppsResponse | undefined {
  const notification: unknown = (message as Record<string, unknown>).MessageNotification;
  if (typeof notification !== 'object' || notification === null) return undefined;
  const n: ServerNotification = notification as ServerNotification;
  const fromServer: boolean = n.peer_cid === undefined || n.peer_cid === null || n.peer_cid === 0n || n.peer_cid === n.cid;
  if (n.cid !== cid || !fromServer || !(n.message instanceof Uint8Array || ArrayBuffer.isView(n.message))) return undefined;
  return externalAppsAnswerOf(decodeWorkspacePayload(n.message as Uint8Array));
}

/** Answers the passkey touch the agent asks for during the Connect named `requestId`. */
function answerChallengesFor(requestId: string, send: (request: Record<string, unknown>) => Promise<void>): () => void {
  const deps: KeyAnswerDeps = { authenticator: createBrowserAuthenticator(window.navigator.credentials, readClientCapabilities()), rpName: RP_NAME, send };
  const answered: Set<string> = new Set();
  return eventEmitter.on('websocket-message', (message: unknown): void => {
    const challenge: SecurityKeyChallengeNotification | null = challengeIn(message);
    if (challenge === null || challenge.request_id !== requestId || answered.has(challenge.challenge_id)) return;
    answered.add(challenge.challenge_id);
    void answerKeyChallenge(deps, challenge);
  });
}
