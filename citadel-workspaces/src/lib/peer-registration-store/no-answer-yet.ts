/**
 * The agent stopped waiting for the peer's answer, and the request still stands.
 *
 * It waits for an hour at most, and someone who is away can take days. Read as a refusal, this
 * took the request off the list and told the person "X did not accept your request" about someone
 * who had not seen it yet. `check-already-registered-predicate-matches-the-agent.mjs` holds the
 * agent's wording to this one.
 */
const NO_ANSWER_YET: RegExp = /has not answered yet/;

/** Whether an agent's `PeerRegisterFailure` message only says that nobody has answered. */
export function isNoAnswerYet(message: string | undefined): boolean {
  return message !== undefined && NO_ANSWER_YET.test(message);
}
