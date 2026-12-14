/**
 * The real `AttemptEndpoint` (consent-backend.ts): `POST /.citadel/oauth/attempt` on this
 * workspace's host, the link's query as the body (contract §2.2). Answers are
 * `{attempt, expires_in}` or `{error, error_description}` (citadel-identity::oauth
 * AttemptResponse / ErrorBody).
 */
import type { AttemptAnswer, AttemptEndpoint } from './consent-backend';

export const ATTEMPT_PATH: string = '/.citadel/oauth/attempt';

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function answerOf(status: number, body: unknown): AttemptAnswer {
  if (status === 200 && isRecord(body) && typeof body.attempt === 'string' && body.attempt.startsWith('cwp_')) {
    return { ok: true, attempt: body.attempt };
  }
  if (status !== 200 && isRecord(body) && typeof body.error === 'string') {
    const detail: string = typeof body.error_description === 'string' ? body.error_description : '';
    return { ok: false, reason: body.error, detail };
  }
  throw new Error(`The workspace answered the sign-in attempt with something unexpected (HTTP ${status}).`);
}

/** `origin` is this page's: the attempt is the workspace's, on the host that served the pop-up. */
export function attemptEndpoint(fetchFn: Fetch, origin: string): AttemptEndpoint {
  return {
    open: async (query: string): Promise<AttemptAnswer> => {
      const response: Response = await fetchFn(`${origin}${ATTEMPT_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: query,
        credentials: 'omit',
        cache: 'no-store',
      });
      const body: unknown = await response.json().catch((): null => null);
      return answerOf(response.status, body);
    },
  };
}
