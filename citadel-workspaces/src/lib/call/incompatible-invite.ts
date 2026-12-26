import type { CallSignalPayload } from '@/types/call-signals';
import { MEDIA_WIRE_VERSION } from './call-constants';
import type { CallManagerInternals } from './call-manager-internals';
import { wireMismatch, type WireMismatch } from './media-wire-mismatch';

/**
 * Declines an invite whose media wire this side cannot speak, and says so here. Returns whether
 * it did: an invite it declined goes no further.
 */
export async function declinedAsIncompatible(
  m: CallManagerInternals,
  from: bigint,
  username: string,
  signal: Extract<CallSignalPayload, { kind: 'CallInvite' }>,
): Promise<boolean> {
  const mismatch: WireMismatch | null = wireMismatch(signal.media_wire_version);
  if (mismatch === null) return false;
  // Declining is the honest answer. Accepting would mean decoding a frame
  // format we do not know, which looks like a broken camera to both sides.
  // Our version goes with it, so the caller can say which of us must update.
  await m.transport.sendSignal(from, {
    kind: 'CallDecline', call_id: signal.call_id, reason: 'unsupported', media_wire_version: MEDIA_WIRE_VERSION,
  });
  m.incompatibleInvite({ caller: { cid: from, username }, mismatch });
  return true;
}
