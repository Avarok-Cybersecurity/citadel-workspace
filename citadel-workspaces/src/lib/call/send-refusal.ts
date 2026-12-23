/**
 * The agent refused a frame this tab sent: what that means, and what the call does about it.
 *
 * Frames are sent without waiting for an answer, and the agent answers only the ones it refuses
 * (MediaSessionFailed: no media session with the peer, or one that belongs to another
 * connection). Nothing read that answer, so a call whose session the agent had dropped -- the
 * link under it was ended and dialled again -- kept counting fifty frames a second as sent while
 * none left, with no way back but hanging up. A refusal is now counted for the readout, and the
 * session is opened again.
 *
 * Pure: the clock and the transport come in through the manager's internals.
 */
import type { CallManagerInternals } from './call-manager-internals';
import { reopenSession } from './media-session-lifecycle';

/** Refused frames arrive fifty a second; a session is opened again at most this often. */
export const SEND_REOPEN_GAP_MS: number = 2_000;

/** What a call is told when the session a refusal asked for could not be opened again. */
export const LOST_MEDIA_SESSION: string = "The call's media connection to this person was lost and could not be set up again.";

/**
 * Whether a MediaSessionFailed about `peer` answers a frame rather than an open: an open's
 * failure arrives only while that open is under way, and a close is sent only once the session
 * is no longer held here. With a session held and no open under way, only a frame was refused.
 */
export function isSendRefusal(m: Pick<CallManagerInternals, 'openSessions' | 'openingSessions'>, peer: bigint): boolean {
  return m.openSessions.has(peer) && !m.openingSessions.has(peer);
}

/** Count the refusal, and open the session again unless one was opened for it moments ago. */
export async function onSendRefused(m: CallManagerInternals, peer: bigint, message: string): Promise<void> {
  if (!isSendRefusal(m, peer)) return;
  m.health.sendRefused(peer, message);
  const now: number = m.now();
  const last: number | undefined = m.sendReopens.get(peer);
  if (last !== undefined && now - last < SEND_REOPEN_GAP_MS) return;
  m.sendReopens.set(peer, now);
  // Its own session, opened again: nothing is taken from a window that holds it. If one does,
  // the open is refused by name and the call says where it is (identity/held-elsewhere.ts).
  await reopenSession(m, peer, LOST_MEDIA_SESSION, false);
}
