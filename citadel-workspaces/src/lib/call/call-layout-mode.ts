/**
 * Collapsed or expanded: how much of the screen a call takes, and what its header says.
 *
 * An audio call has nothing to look at, so it gets no stage: the conversation's own header becomes
 * the call ("collapsed"). A camera or a shared screen does have something to look at, so the media
 * stage opens below the same header ("expanded"), and closes a grace period after the last one
 * turns off, so a quick camera toggle does not bounce the layout.
 *
 * Pure: time is passed in, nothing here reads a clock, a socket or the DOM.
 */
import type { CallParticipant, CallState, CallStatus } from './call-state';
import { hasAnswered, stillInCall } from './participant-presence';
import type { ConnectionQuality } from '@/components/call/ParticipantTile';

export type CallLayoutMode = 'collapsed' | 'expanded';

/** How long the stage stays after the last camera or share turns off. */
export const COLLAPSE_GRACE_MS: number = 1_500;
/** How long a face holds the front of the group stack before another speaker may take it. */
export const SPEAKER_HOLD_MS: number = 1_500;
/** Faces drawn in a group's stack before the rest become "+N". */
export const STACK_FACES: number = 3;

/** Whether anyone in the call (this person included) is sending a camera or a screen. */
export function hasVisualMedia(call: CallState): boolean {
  if (call.selfMedia.video || call.selfMedia.screen) return true;
  return [...call.participants.values()].some((p: CallParticipant): boolean => stillInCall(p) && (p.media.video || p.media.screen));
}

export interface LayoutInput {
  visual: boolean;
  /** When visual media was last seen on; null when it never was. */
  lastVisualAt: number | null;
  now: number;
  /** The person hid the video themselves (the stage's collapse button). */
  hiddenByChoice: boolean;
}

export function callLayoutMode({ visual, lastVisualAt, now, hiddenByChoice }: LayoutInput): CallLayoutMode {
  if (hiddenByChoice) return 'collapsed';
  if (visual) return 'expanded';
  if (lastVisualAt !== null && now - lastVisualAt < COLLAPSE_GRACE_MS) return 'expanded';
  return 'collapsed';
}

/** Milliseconds until an expanded stage in its grace period collapses; null when nothing is pending. */
export function collapseDueIn({ visual, lastVisualAt, now }: Pick<LayoutInput, 'visual' | 'lastVisualAt' | 'now'>): number | null {
  if (visual || lastVisualAt === null) return null;
  const left: number = COLLAPSE_GRACE_MS - (now - lastVisualAt);
  return left > 0 ? left : null;
}

/**
 * Whether the media stage is on screen. A failure always is (the stage carries the reason and the
 * way to call again); a call still ringing in is not, because nobody has joined it yet.
 */
export function stageShown(status: CallStatus, mode: CallLayoutMode): boolean {
  if (status === 'ended' || status === 'ringing-in') return false;
  return status === 'failed' || mode === 'expanded';
}

/** The others who have actually answered: still ringing is not "in the call". */
export function answeredOthers(call: CallState): CallParticipant[] {
  return [...call.participants.values()].filter(hasAnswered);
}

/** People in the call, this person included; ringing invitees are not counted. */
export function inCallCount(call: CallState): number {
  return answeredOthers(call).length + 1;
}

/**
 * CallStatus has no reconnecting state; the honest signal is link quality. Reconnecting while
 * every answered peer has gone silent long enough to read as lost (one peer in a 1:1 call).
 */
export function isReconnecting(call: CallState, qualities: ReadonlyMap<bigint, ConnectionQuality>): boolean {
  if (call.status !== 'active') return false;
  const answered: CallParticipant[] = answeredOthers(call);
  return answered.length > 0 && answered.every((p: CallParticipant): boolean => qualities.get(p.cid) === 'lost');
}

export type CallPhase = 'incoming' | 'ringing' | 'connecting' | 'active' | 'reconnecting' | 'failed' | 'ended';

export function callPhase(call: CallState, qualities: ReadonlyMap<bigint, ConnectionQuality>): CallPhase {
  switch (call.status) {
    case 'ringing-in': return 'incoming';
    case 'ringing-out': return 'ringing';
    case 'connecting': return 'connecting';
    case 'failed': return 'failed';
    case 'ended': return 'ended';
    case 'active': return isReconnecting(call, qualities) ? 'reconnecting' : 'active';
  }
}

export interface StatusWordsInput {
  phase: CallPhase;
  group: boolean;
  count: number;
  /** The connect has taken long enough to say so (STILL_CONNECTING_AFTER_MS). */
  slow: boolean;
  video: boolean;
}

/** The header's status words. Never the timer: that is drawn beside them, hidden from readers. */
export function callStatusWords({ phase, group, count, slow, video }: StatusWordsInput): string {
  switch (phase) {
    case 'incoming': return `Incoming ${video ? 'video' : 'audio'} call`;
    case 'ringing': return 'Calling…';
    case 'connecting': return slow ? 'Still connecting…' : 'Connecting…';
    case 'reconnecting': return 'Reconnecting…';
    case 'failed': return 'Call failed';
    case 'ended': return 'Call ended';
    case 'active': return group ? `${count} in call` : 'On call';
  }
}

/** Who is muted, in words, so a red circle is never the only cue. Your own mute comes first. */
export function mutedNote(selfMuted: boolean, mutedPeer: string | null): string | null {
  if (selfMuted) return 'You’re muted';
  return mutedPeer === null ? null : `${mutedPeer} is muted`;
}

/**
 * What the one polite live region says as the phase changes; null says nothing new. Incoming has
 * its own assertive announcement and a failure its own alert, so neither is repeated here.
 */
export function phaseAnnouncement(phase: CallPhase, previous: CallPhase | null, title: string): string | null {
  if (phase === previous) return null;
  switch (phase) {
    case 'ringing': return `Calling ${title}`;
    case 'connecting': return 'Connecting';
    case 'active': return previous === 'reconnecting' ? 'Reconnected' : 'Connected';
    case 'reconnecting': return 'Reconnecting';
    case 'ended': return 'Call ended';
    case 'incoming':
    case 'failed':
      return null;
  }
}

/** The face at the front of a group stack, and since when. */
export interface FrontPick {
  cid: bigint | null;
  since: number;
}

/**
 * Who leads the stack. A speaker takes the front; the face there keeps it while still speaking or
 * until it has held it SPEAKER_HOLD_MS, so the stack does not reshuffle on every breath.
 */
export function nextFront(previous: FrontPick, speaking: readonly bigint[], present: readonly bigint[], now: number): FrontPick {
  const kept: boolean = previous.cid !== null && present.includes(previous.cid);
  if (kept && previous.cid !== null && (speaking.includes(previous.cid) || now - previous.since < SPEAKER_HOLD_MS)) return previous;
  const next: bigint | undefined = speaking.find((cid: bigint): boolean => present.includes(cid));
  if (next !== undefined) return { cid: next, since: now };
  return kept ? previous : { cid: null, since: now };
}

/** The faces drawn (front first) and how many are folded into "+N". */
export function stackFaces<T extends { cid: bigint }>(people: readonly T[], front: bigint | null): { faces: T[]; overflow: number } {
  const ordered: T[] = [...people].sort((a: T, b: T): number => Number(b.cid === front) - Number(a.cid === front));
  return { faces: ordered.slice(0, STACK_FACES), overflow: Math.max(0, ordered.length - STACK_FACES) };
}
