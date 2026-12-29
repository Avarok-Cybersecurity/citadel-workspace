/**
 * An automatic frame that could not go: written down, never shown.
 *
 * Typing, presence, the readiness probe, receipts and call liveness ride the plain path straight
 * onto the live link (message-send-operations.ts `sendPlainCommand`). Nobody typed them, so their
 * failure is no one's to be told about -- a toast for a typing indicator is noise, and a dead link
 * fails every one. What a failure IS worth is a line in the debug log and one in the bug report's
 * connection trace, so a report about "they never see me typing" carries the reason.
 *
 * The trace holds kinds and short tokens only (connection-trace.ts): the frame's kind and the
 * failure's class or error name, never the peer, the reason text or the payload. The peer keys
 * the rate limit and stays here.
 */
import { debugLog } from '@/lib/debug-config';
import { traceConnection } from '@/lib/bug-report/connection-trace';

/** How long one contact's automatic-send failures stay out of the trace after one is noted. */
export const AUTOMATIC_FAILURE_TRACE_INTERVAL_MS: number = 30_000;

const lastTraced: Map<bigint, number> = new Map();
let lastTracedElsewhere: number | undefined;

/**
 * Note that an automatic frame to `peerCid` could not go. Always logged; traced at most once per
 * contact per interval.
 */
export function noteAutomaticSendFailure(peerCid: bigint, frame: string, cause: string, detail: unknown, now: number): void {
  debugLog('AutomaticSend', `[P2P] ${frame} to ${peerCid.toString().slice(0, 8)}... did not go (${cause}):`, detail);
  const previous: number | undefined = lastTraced.get(peerCid);
  if (previous !== undefined && now - previous < AUTOMATIC_FAILURE_TRACE_INTERVAL_MS) return;
  lastTraced.set(peerCid, now);
  traceConnection('auto-send-failed', `${frame}:${cause}`);
}

/**
 * Note a send failure that answers a request this window holds no automatic frame for: another
 * window's frame, an answer that came twice, or a queued send whose own caller shows the refusal.
 * Always logged; traced at most once per interval, as `elsewhere:<cause>`.
 */
export function noteSendFailureElsewhere(cause: string, detail: unknown, now: number): void {
  debugLog('AutomaticSend', `[P2P] a send answered here was not this window's automatic frame (${cause}):`, detail);
  if (lastTracedElsewhere !== undefined && now - lastTracedElsewhere < AUTOMATIC_FAILURE_TRACE_INTERVAL_MS) return;
  lastTracedElsewhere = now;
  traceConnection('auto-send-failed', `elsewhere:${cause}`);
}
