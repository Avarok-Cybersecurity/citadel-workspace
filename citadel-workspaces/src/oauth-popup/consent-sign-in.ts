/**
 * One consent sign-in over the pop-up's agent, as the requests it makes in order: a typed sign-in
 * is one Connect; a sign-in with the key a pairing enrolled first signs out the connection that
 * pairing opened (it predates the attempt), then connects anew. The link is the only I/O.
 */
import { isDeviceKeySignIn, type ConsentSignIn } from './consent-backend';
import { connectOutcomeOf, consentConnect, consentDisconnect, disconnectAnswerOf, type ConnectOutcome } from './consent-agent-wire';

export interface AgentLink {
  /** Sends `request` and resolves with the first message `answerOf` reads, or rejects after `timeoutMs`. */
  exchange<T>(request: Record<string, unknown>, answerOf: (message: unknown) => T | undefined, timeoutMs: number): Promise<T>;
}

export interface SignInTimeouts {
  readonly connectMs: number;
  readonly answerMs: number;
}

/** `requestId` names the Connect, so a passkey touch is answered for it alone (consent-agent.ts). */
export async function freshConnection(
  link: AgentLink, requestId: string, serverAddress: string, credentials: ConsentSignIn, timeouts: SignInTimeouts,
): Promise<ConnectOutcome> {
  if (isDeviceKeySignIn(credentials)) {
    const ending: string = crypto.randomUUID();
    await link.exchange(consentDisconnect(ending, credentials.joinedCid), (m: unknown) => disconnectAnswerOf(m, ending), timeouts.answerMs);
  }
  const username: string = credentials.username.trim();
  return link.exchange(consentConnect(requestId, serverAddress, credentials), (m: unknown) => connectOutcomeOf(m, requestId, username), timeouts.connectMs);
}
