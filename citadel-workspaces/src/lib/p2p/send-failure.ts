/**
 * The agent's answer when it could not send a message.
 *
 * `MessageSendFailure` is returned by the agent when the peer channel is not
 * there (`requests/message.rs`: "Peer connection for {peer_cid} not found") and
 * when the send times out. Until this module existed, the UI contained no
 * reference to that response ANYWHERE -- not in the routing rules, not in a
 * handler -- so the answer was discarded, the bubble stayed `sent`, and the
 * message went nowhere with nothing said. Measured against the live server: 125
 * such refusals in one session while both directions of a conversation showed
 * `sent` and neither arrived.
 *
 * What is said to a person, and what is not (`judgeSendFailure`). A failure that
 * answers a request belongs to whoever made the request: a chat message's is
 * shown on the message, by the send that awaits it; a frame nobody wrote -- a
 * heartbeat, a receipt, a document's sync -- is written to the trace. Neither is
 * announced here. Before, an answer this window could not place was taken for
 * the person's own message, and "Message not sent" was shown for frames another
 * window sent, for an answer that came twice, and during calls with nothing
 * typed. Only the agent's own word that a queued message was lost, which answers
 * no request, is announced.
 */
import { eventEmitter } from '../event-emitter';
import { refusedSession } from '@/lib/sessions/ownership-refusal';
import { failureClass } from '@/lib/bug-report/connection-trace';
import { noteAutomaticSendFailure, noteSendFailureElsewhere } from './automatic-send-failure';
import type { AutomaticFrame } from './delivery-class';

/** The shape the agent sends. `peer_cid` is not part of it; see the note above. */
export interface SendFailure {
  cid?: bigint | string;
  message?: string;
  request_id?: string | null;
}

/** Extract the failure from a response envelope, or `null` if it is not one. */
export function readSendFailure(response: unknown): SendFailure | null {
  if (typeof response !== 'object' || response === null) return null;
  const variant: unknown = (response as Record<string, unknown>).MessageSendFailure;
  if (typeof variant !== 'object' || variant === null) return null;
  return variant as SendFailure;
}

/** What the agent said, as it said it; a blank reason still has to say something. */
export function failureReason(failure: SendFailure): string {
  const raw: string = (failure.message ?? '').trim();
  return raw.length > 0 ? raw : 'The connection service could not send the message.';
}

/** A failure's reason as a trace token; the text itself stays out of the trace. */
function failureCause(failure: SendFailure): string {
  const raw: string = (failure.message ?? '').trim();
  return NO_CHANNEL.test(raw) ? 'no-channel' : failureClass(raw);
}

/** `requests/message.rs`: "Peer connection for {peer_cid} not found". */
const NO_CHANNEL: RegExp = /^Peer connection for \d+ not found$/;

/**
 * `requests/message.rs`: "Connection for {cid} not found": the agent holds no session for the
 * sender. Every request of that session gets it, and just after the in-page agent restarts it only
 * means "not yet". Whether the session is gone is sessions-lost-with-agent.ts's to find out and say.
 */
const NO_SESSION: RegExp = /^Connection for (\d+) not found$/;

/** How long the same session's lost-message notices stay quiet after one is shown. */
export const REPORT_INTERVAL_MS: number = 15_000;

const lastReported: Map<string, number> = new Map();

/** A frame nobody wrote that this window handed to the link, until it is answered. */
export interface AutomaticSend {
  readonly peer: bigint;
  readonly frame: AutomaticFrame;
}

/** This window's automatic frames awaiting an answer, by request id; oldest dropped past the cap. */
const automaticSends: Map<string, AutomaticSend> = new Map();
const AUTOMATIC_SENDS_KEPT: number = 512;

/** Only so its failure is traced by kind: what is announced never depends on this record. */
export function noteAutomaticSend(requestId: string, send: AutomaticSend): void {
  automaticSends.set(requestId, send);
  if (automaticSends.size > AUTOMATIC_SENDS_KEPT) {
    const oldest: string | undefined = automaticSends.keys().next().value;
    if (oldest !== undefined) automaticSends.delete(oldest);
  }
}

/** Reset the throttle. Tests use this; nothing else should need it. */
export function resetSendFailureThrottle(): void {
  lastReported.clear();
  automaticSends.clear();
}

/** What a send failure is, and so who hears of it. */
export type SendFailureVerdict =
  /** This window's own frame nobody wrote: traced by its kind. */
  | { readonly kind: 'automatic'; readonly send: AutomaticSend; readonly cause: string }
  /** The window has lost its place in the session: use-detached-window.tsx takes it up again, or says so. */
  | { readonly kind: 'window-detached' }
  /** The agent holds no session for the sender. */
  | { readonly kind: 'no-session'; readonly cid: bigint }
  /** The agent's own word, answering no request, that a queued message was lost: said to the person. */
  | { readonly kind: 'lost-from-queue'; readonly failure: SendFailure }
  /** It answers a request, and this window holds no automatic frame by that id: the requester's to show. */
  | { readonly kind: 'answers-a-request'; readonly cause: string };

/** The verdict on `response`, a send failure, given this window's record of the request (if any). */
export function judgeSendFailure(response: unknown, own: AutomaticSend | undefined): SendFailureVerdict | null {
  const failure: SendFailure | null = readSendFailure(response);
  if (!failure) return null;
  if (own !== undefined) return { kind: 'automatic', send: own, cause: failureCause(failure) };
  if (refusedSession(response) !== null) return { kind: 'window-detached' };
  const noSession: RegExpExecArray | null = NO_SESSION.exec((failure.message ?? '').trim());
  if (noSession) return { kind: 'no-session', cid: BigInt(noSession[1]) };
  if (typeof failure.request_id !== 'string') return { kind: 'lost-from-queue', failure };
  return { kind: 'answers-a-request', cause: failureCause(failure) };
}

/**
 * Report a lost message once per session per interval.
 *
 * Returns true when it was reported, false when throttled -- so a caller (and a
 * test) can tell the difference between "nothing happened" and "we already
 * said so".
 */
export function reportSendFailure(failure: SendFailure, now: number = Date.now()): boolean {
  const key: string = String(failure.cid ?? 'unknown');
  const previous: number | undefined = lastReported.get(key);
  if (previous !== undefined && now - previous < REPORT_INTERVAL_MS) return false;
  lastReported.set(key, now);
  eventEmitter.emit('p2p:send-failed', { cid: failure.cid, reason: failureReason(failure) });
  return true;
}

/**
 * Read a response and, if it is a send failure, act on its verdict.
 *
 * Returns true when the response WAS a failure, so the caller can stop. One
 * call rather than two keeps the handler at its length limit and keeps the
 * decision -- what counts as a failure, who hears of it -- in this file.
 */
export function consumeSendFailure(response: unknown): boolean {
  const failure: SendFailure | null = readSendFailure(response);
  if (!failure) return false;
  const requestId: string = typeof failure.request_id === 'string' ? failure.request_id : '';
  const verdict: SendFailureVerdict | null = judgeSendFailure(response, automaticSends.get(requestId));
  if (verdict === null) return false;
  switch (verdict.kind) {
    case 'automatic':
      automaticSends.delete(requestId);
      noteAutomaticSendFailure(verdict.send.peer, verdict.send.frame, verdict.cause, failure.message, Date.now());
      return true;
    case 'window-detached':
      return true;
    case 'no-session':
      eventEmitter.emit('agent:session-refused', verdict.cid);
      return true;
    case 'lost-from-queue': {
      // `false` only means this session was told within REPORT_INTERVAL_MS.
      const _told: boolean = reportSendFailure(verdict.failure);
      return true;
    }
    case 'answers-a-request':
      noteSendFailureElsewhere(verdict.cause, failure.message, Date.now());
      return true;
  }
}
