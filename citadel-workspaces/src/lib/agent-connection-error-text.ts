/**
 * What a person reads when a request failed only because no agent was connected at that moment,
 * and whether an error is one of those. Read by getUserFriendlyErrorMessage (error-messages.ts) and
 * by what tells the agent things in the background (agent-conversations/bind-agent-conversations.ts).
 *
 * The page's own words for its connection (the spacing between reconnect attempts, a leader tab
 * without a client, a proxied request the leader never acknowledged) are not for the person: they
 * reached the screen as "Something went wrong: Leader failed to send request: Not reconnecting to
 * the Citadel agent yet ..." (work.avarok.net, 2026-12-22), with the desktop agent quit.
 */
import { describeError } from './describe-error';

/**
 * The agent socket failed. Not "check your internet connection": the socket is to the agent on
 * this machine, and when it fails the usual cause is that the agent is not running or is
 * restarting. A real loss of network has its own banner (OfflineBanner).
 */
export const AGENT_UNREACHABLE_TEXT: string = 'Unable to reach the Citadel agent on this machine. It may not be running yet, or may be restarting. Try again in a moment.';

/** No agent was connected for a moment: the page is reconnecting, or moving to the one in this browser. */
export const STILL_CONNECTING_TEXT: string = 'Citadel is still connecting. Try again in a moment.';

/** A stringified Error's prefix, and how a follower tab's proxied request reports the leader's failure (websocket-service/send-request.ts). */
const FROM_THE_LEADER: RegExp = /^(?:Error:\s*)?(?:Leader failed to send request:\s*)?/i;

const UNREACHABLE: readonly string[] = ['WebSocket connection failed', 'Failed to initialize WASM client'];
const NOT_CONNECTED_YET: readonly string[] = [
  // reconnect-backoff.ts ReconnectDeferredError
  'Not reconnecting to the Citadel agent yet',
  // websocket-service/agent-requests.ts, a leader between clients
  'WebSocket client not available',
  // multi-instance/send-to-leader.ts
  'The leader never acknowledged this request',
];

/** The person's words for `message`, when it only says no agent was connected; otherwise null. */
export function agentConnectionErrorText(message: string): string | null {
  const own: string = message.replace(FROM_THE_LEADER, '');
  if (UNREACHABLE.some((s: string): boolean => own.includes(s))) return AGENT_UNREACHABLE_TEXT;
  if (NOT_CONNECTED_YET.some((s: string): boolean => own.startsWith(s))) return STILL_CONNECTING_TEXT;
  return null;
}

/** Whether `error` says only that no agent was connected when it was sent. */
export function isNoAgentConnected(error: unknown): boolean {
  return agentConnectionErrorText(describeError(error)) !== null;
}
