/**
 * Why a message the person sent is still in the composer, in their words.
 *
 * Nothing is sent again by itself: the text stays, the composer says so until it goes, and the
 * person decides. A reason they can act on ("Permission denied: …") is kept as it came; the
 * transport's own vocabulary for "the agent was restarting" is not one.
 */
import { describeFailure } from '@/lib/failure-message';
import { OWNERSHIP_REFUSAL } from '@/lib/sessions/ownership-refusal';
import { CONNECTION_LOST, REQUEST_TIMED_OUT } from '@/lib/websocket/request-response';

export const NOT_SENT: string = 'Not sent.';
export const CONNECTION_DROPPED: string = 'The connection dropped. Your message is still in the box.';

const OF_THE_CONNECTION: readonly string[] = [CONNECTION_LOST, REQUEST_TIMED_OUT, OWNERSHIP_REFUSAL, 'the websocket service is not ready', 'Not reconnecting to the Citadel agent yet'];

export function notSentReason(error: unknown): string {
  const reason: string = describeFailure(error, CONNECTION_DROPPED);
  return OF_THE_CONNECTION.some((known: string): boolean => reason.includes(known)) ? CONNECTION_DROPPED : reason;
}
