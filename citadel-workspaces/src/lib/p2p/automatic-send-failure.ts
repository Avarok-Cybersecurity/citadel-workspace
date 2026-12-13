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
import { P2PCommandType, isMessagingLayerPayload, isCallSignalPayload, type P2PCommand } from '@/types/p2p-commands';

/** How long one contact's automatic-send failures stay out of the trace after one is noted. */
export const AUTOMATIC_FAILURE_TRACE_INTERVAL_MS: number = 30_000;

const lastTraced: Map<bigint, number> = new Map();

/** The frame's kind for the trace: the layer, the call signal, or the command type. */
export function frameKindOf(command: P2PCommand): string {
  if (command.type === P2PCommandType.MessagingLayerCommand && isMessagingLayerPayload(command.payload)) return command.payload.layer.type;
  if (command.type === P2PCommandType.CallSignal && isCallSignalPayload(command.payload)) return command.payload.kind;
  return command.type;
}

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
