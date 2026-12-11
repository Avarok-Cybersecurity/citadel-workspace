/**
 * The agent's refusal of a request from a window that is not attached to the session it names.
 *
 * Its wording is the agent's own, and every panel showed it as it came: "Session unavailable
 * to this connection", under Settings, in toasts, beside a file. It is put into words for a
 * person where an answer reaches this tab (multi-instance/router-forwarding.ts), so no place
 * that shows an error has to know about it, and the window itself acts on it
 * (components/ui/use-detached-window.tsx): it joins the session again, or says it is elsewhere.
 */

/** `REFUSED` in citadel-internal-service/src/kernel/requests/mod.rs; held to it by a test. */
export const AGENT_OWNERSHIP_REFUSAL: string = 'Session unavailable to this connection';

export const OWNERSHIP_REFUSAL: string = 'This window lost its place in the account. Try again in a moment.';

/** The fields a failure's text arrives in: `message` on most, `error` on ConnectionManagementFailure. */
const TEXT_FIELDS: readonly ['message', 'error'] = ['message', 'error'];

export function isOwnershipRefusal(error: unknown): boolean {
  return error instanceof Error && error.message === OWNERSHIP_REFUSAL;
}

function only(message: unknown): [string, Record<string, unknown>] | null {
  if (typeof message !== 'object' || message === null) return null;
  const entries: [string, unknown][] = Object.entries(message);
  if (entries.length !== 1) return null;
  const [variant, body] = entries[0];
  return typeof body === 'object' && body !== null ? [variant, body as Record<string, unknown>] : null;
}

/** `message` with the agent's refusal in plain words; anything else is returned as it is. */
export function withPlainRefusal(message: unknown): unknown {
  const answer: [string, Record<string, unknown>] | null = only(message);
  if (answer === null) return message;
  const [variant, body] = answer;
  if (variant === 'Response') {
    const inner: unknown = withPlainRefusal(body);
    return inner === body ? message : { Response: inner };
  }
  const field: 'message' | 'error' | undefined = TEXT_FIELDS.find((f) => body[f] === AGENT_OWNERSHIP_REFUSAL);
  return field === undefined ? message : { [variant]: { ...body, [field]: OWNERSHIP_REFUSAL } };
}

/** The session an answer says this window has no part in, or null for any other message. */
export function refusedSession(message: unknown): bigint | null {
  const answer: [string, Record<string, unknown>] | null = only(message);
  if (answer === null) return null;
  const [variant, body] = answer;
  if (variant === 'Response') return refusedSession(body);
  if (!TEXT_FIELDS.some((f) => body[f] === OWNERSHIP_REFUSAL)) return null;
  return typeof body.cid === 'bigint' ? body.cid : null;
}
