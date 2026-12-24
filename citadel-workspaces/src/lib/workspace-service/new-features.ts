/**
 * `ClaimNewFeatures` on the kernel: whether this account is still to be shown the current
 * "What's new" set. The kernel records the set as it answers true, so only the first ask of the
 * account -- from any window, browser or device -- is told true (kernel/new_features.rs).
 */
import type { ProtocolSender } from './workspace-operations';
import { awaitWriteResponse } from './await-write-response';

/** A server from before the request refuses it by name (its frame decoder's serde error). */
const UNKNOWN_REQUEST: RegExp = /unknown variant `ClaimNewFeatures`/;

/** `show_update` from a `NewFeatures` answer, or null for anything else. */
export function parseShowUpdate(payload: unknown): boolean | null {
  if (!payload || typeof payload !== 'object') return null;
  const show: unknown = (payload as Record<string, unknown>).show_update;
  return typeof show === 'boolean' ? show : null;
}

/** Resolves with the kernel's `show_update`; false from a server that does not know the request. */
export async function claimNewFeatures(sender: ProtocolSender): Promise<boolean> {
  let answered: boolean | null = null;
  try {
    await awaitWriteResponse('ClaimNewFeatures', sender, 'ClaimNewFeatures', (payload: unknown): boolean => {
      answered = parseShowUpdate(payload);
      return answered !== null;
    });
  } catch (error: unknown) {
    if (error instanceof Error && UNKNOWN_REQUEST.test(error.message)) return false;
    throw error;
  }
  if (answered === null) throw new Error('ClaimNewFeatures: the server\'s answer carried no show_update');
  return answered;
}
