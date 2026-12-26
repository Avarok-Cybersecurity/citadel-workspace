/**
 * The identity lines of the call diagnostics: which window, which agent, which connection and
 * which media session this tab's call is on, and how often something arrived that was not for
 * it. With these, two people's pasted reports show whether their ends were on one connection,
 * and a mix-up stops reading as packet loss.
 *
 * Redacted by construction, as the rest of the report is: the tail of a random id, a count.
 */
import type { CallIdentity, NotForThisCall, SessionBinding } from './call-identity';

/** What each count means, in the order shown. A new refusal must be given words to compile. */
const REFUSAL_WORDS: Record<NotForThisCall, string> = {
  wrong_recipient: 'signals for another account',
  unknown_call: 'signals for another call',
  not_a_participant: 'signals from outside the call',
  second_answer: 'answers from a second window',
  foreign_open: "another tab's media sessions",
  relay_refused: "frames relayed for a session the sending tab does not hold",
  owned_by_another_window: 'opens refused because another window holds the call',
  binding_mismatch: 'heartbeats naming another connection',
  binding_unresolved: 'peers the two ends could not agree a connection with',
};

/** Which agent the tab talks to, in words (`AgentMode`). */
export function agentWords(mode: 'undecided' | 'loopback' | 'worker'): string {
  return mode === 'loopback' ? 'installed on this device' : mode === 'worker' ? 'running in this page' : 'not chosen yet';
}

function tail(id: string, length: number): string {
  return `…${id.slice(-length)}`;
}

function bindingText(binding: SessionBinding | null): string {
  if (binding === null) return 'media session: none this tab opened';
  const connection: string = binding.peerConnection === null ? 'unnamed' : tail(binding.peerConnection, 8);
  return `media session: connection ${connection}, generation ${binding.generation}`;
}

export function identityLines(
  identity: CallIdentity,
  agent: string,
  peers: ReadonlyArray<{ peer: bigint; label: string }>,
): string[] {
  const refused: string[] = (Object.keys(REFUSAL_WORDS) as NotForThisCall[])
    .filter((reason: NotForThisCall): boolean => identity.counted(reason) > 0)
    .map((reason: NotForThisCall): string => `${REFUSAL_WORDS[reason]}: ${identity.counted(reason)}`);
  return [
    `Window ${tail(identity.window, 4)}; agent: ${agent}`,
    ...peers.map(({ peer, label }): string => `${label} ${bindingText(identity.bindingFor(peer))}`),
    `Not for this call: ${refused.length === 0 ? 'nothing' : refused.join('; ')}`,
  ];
}
