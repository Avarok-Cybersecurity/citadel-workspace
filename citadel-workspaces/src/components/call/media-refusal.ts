/**
 * Reading the agent's refusal of a frame off the wire (use-media-follows-the-connection.ts).
 *
 * Its own module so that it loads with the first MediaSessionFailed, not with the landing page:
 * the hook that listens is mounted app-wide, and all it keeps there is the test for the variant.
 */
import { notificationCid } from '@/lib/sessions/notification-ownership';
import { wireCid } from './use-inbound-media';

/** The peer and the agent's words from a MediaSessionFailed addressed to `selfCid`, or null. */
export function refusalFor(message: Record<string, unknown>, selfCid: bigint): { peer: bigint; message: string } | null {
  const failed: unknown = message.MediaSessionFailed;
  if (typeof failed !== 'object' || failed === null) return null;
  const { peer_cid: peerCid, message: words } = failed as { peer_cid?: unknown; message?: unknown };
  const peer: bigint | null = wireCid(peerCid);
  if (notificationCid(message) !== selfCid || peer === null) return null;
  return { peer, message: typeof words === 'string' ? words : 'no reason given' };
}
