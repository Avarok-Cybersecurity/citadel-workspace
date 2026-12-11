/**
 * Sending a report to Avarok over the control plane (`POST <base>/bug-reports`, deploy/tenant-worker/
 * control/bug-reports.mjs). The fetch is injected (SBIO). A refusal is said in the words the
 * person reads; a report that could not be sent is never queued to go later without them.
 */
import { readControlPlaneBase } from '@/lib/onboarding/control-plane-config';
import type { BugReport } from './report-model';

export type SendOutcome =
  | { readonly kind: 'sent'; readonly id: string }
  /** `status` is the control plane's answer, or null when there was none. */
  | { readonly kind: 'refused'; readonly sentence: string; readonly status: number | null };

/** Where reports go: under the control plane the page names, or nowhere when it names none. */
export function bugReportsPath(doc: Parameters<typeof readControlPlaneBase>[0]): string | undefined {
  const base: string | undefined = readControlPlaneBase(doc);
  return base === undefined ? undefined : `${base}/bug-reports`;
}

/** How long one send may take before it counts as not sent: a hung request must not hold the button. */
const SEND_TIMEOUT_MS: number = 30_000;

/** What each refusal the control plane answers means to the person sending. */
export const REFUSAL_SENTENCE: Readonly<Record<number, string>> = {
  413: 'The report is too large to send. Remove some console lines and try again.',
  422: 'The report still contained something that looked like a key or an address, so it was not sent. Remove the highlighted lines and try again.',
  429: 'You have sent several reports recently. Copy or download this one, or try again in an hour.',
  503: 'Reports are paused right now. Copy or download this one instead.',
};

const ELSEWHERE: string = 'The report could not be sent from here. Copy or download it instead.';

const refused = (status: number | null): SendOutcome => ({
  kind: 'refused', status, sentence: (status === null ? undefined : REFUSAL_SENTENCE[status]) ?? ELSEWHERE,
});

export async function sendReport(post: typeof fetch, path: string | undefined, report: BugReport): Promise<SendOutcome> {
  if (path === undefined) return refused(null);
  let response: Response;
  try {
    response = await post(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
      credentials: 'omit',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    return refused(null);
  }
  if (response.status !== 201) return refused(response.status);
  // Sent only once the control plane names what it stored: a 201 with no id proves nothing.
  const body: unknown = await response.json().catch((): null => null);
  const id: unknown = typeof body === 'object' && body !== null ? (body as { id?: unknown }).id : undefined;
  return typeof id === 'string' && id !== '' ? { kind: 'sent', id } : refused(null);
}
