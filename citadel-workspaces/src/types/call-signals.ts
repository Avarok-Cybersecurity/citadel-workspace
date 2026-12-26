/**
 * Call-signalling wire types.
 *
 * Owns the vocabulary of the CallSignal P2P command: what an invite, accept,
 * decline, end, media-state change, keyframe request and heartbeat carry on the
 * wire, plus the track/kind/flag constants shared with the Rust media
 * transport. Split out of p2p-commands.ts so the general P2P envelope module
 * does not accrete the whole calling protocol; p2p-commands re-exports
 * everything here, so import sites are unaffected.
 */

/** Which media a participant is contributing. */
export interface CallMediaKinds {
  audio: boolean;
  video: boolean;
  screen: boolean;
  /**
   * Video is on but paused because the link cannot carry it: audio only until
   * it is clean again. Optional on the wire, since an older peer never sends
   * it; this app always sets it in what it announces.
   */
  pausedForLink?: boolean;
}

/** What a peer can decode, so the SENDER can pick something it can play.
 *
 * Decode support is consistently broader than encode support, so negotiating on
 * the receiver's decode list is what lets each sender use its best available
 * encoder instead of collapsing everyone to a common denominator.
 */
export interface CallCodecCapabilities {
  audio: string[];
  video: Array<{ codec: string; hardware: boolean; maxHeight: number }>;
}

export type CallDeclineReason = 'busy' | 'rejected' | 'unsupported' | 'no-devices';
export type CallEndReason = 'hangup' | 'error' | 'timeout' | 'unanswered';

/** Track numbering, shared with the Rust transport's TrackId. */
export const CALL_TRACK_AUDIO: number = 0;
export const CALL_TRACK_VIDEO: number = 1;
/** Low-resolution video, sent to everyone who is not the active speaker. */
export const CALL_TRACK_VIDEO_THUMBNAIL: number = 2;
/**
 * A shared screen, which is video but not a face.
 *
 * Its own track rather than a second camera stream, because the two are shown
 * in different places and at different sizes: a screen goes on the stage at
 * full width and a face goes in a tile beside it. Sharing one track would make
 * the receiver guess which it had, and guessing wrong puts somebody's desktop
 * in a 120px circle.
 */
export const CALL_TRACK_SCREEN: number = 3;

/** TrackKind on the wire: matches citadel_media's TrackKind discriminants. */
export const CALL_KIND_AUDIO: number = 0;
export const CALL_KIND_VIDEO: number = 1;

/** FrameFlags bits, matching citadel_media::FrameFlags. */
export const CALL_FLAG_KEYFRAME: number = 0b0001;
export const CALL_FLAG_DISCARDABLE: number = 0b0010;

export type CallSignalPayload =
  | {
      kind: 'CallInvite';
      call_id: string;
      media: CallMediaKinds;
      codecs: CallCodecCapabilities;
      /** Bumped when the frame wire format changes. A peer that does not
       * recognise it declines as 'unsupported' instead of decoding garbage,
       * with its own version, so the caller can say who must update. */
      media_wire_version: number;
      /** Present for a group call: everyone the caller is inviting, so each
       * participant can build the same mesh without a central authority. */
      group?: { room_id: string; members: string[] };
      /** The codec this sender will ENCODE with, so the receiver can configure
       * its decoder for what actually arrives instead of guessing from its own
       * encoder preference — which breaks the moment the two machines differ.
       * Optional for wire compatibility with peers that predate it. */
      video_send_codec?: string | null;
    }
  /** `window` names the answering window, so a caller whose invite rang in several windows of
   *  one account can tell their answers apart (lib/call/identity/answering-window.ts). Absent
   *  from a peer that predates it. */
  | { kind: 'CallAccept'; call_id: string; codecs: CallCodecCapabilities; media: CallMediaKinds; video_send_codec?: string | null; window?: string }
  /** `media_wire_version`: the decliner's, on an 'unsupported' decline. Absent from a peer
   * older than wire version 2, which is how its age is told. */
  | { kind: 'CallDecline'; call_id: string; reason: CallDeclineReason; media_wire_version?: number }
  | { kind: 'CallEnd'; call_id: string; reason: CallEndReason }
  /** Mic/camera/screen toggled, so the far side can show the right tile state
   * instead of inferring it from a stream that simply stopped arriving.
   * Also carries a renegotiated send codec: the caller only learns the callee's
   * decode list from the accept, so its invite-time codec choice may change. */
  | {
      kind: 'CallMediaState';
      call_id: string;
      media: CallMediaKinds;
      video_send_codec?: string | null;
      /** From the caller: the window of the recipient's account whose answer it took. Every other
       *  window of that account stands down (lib/call/identity/answering-window.ts). It rides this
       *  signal, which a page that predates it reads as the caller's media unchanged. */
      answered_by?: string;
    }
  /**
   * A point drawn on the shared screen.
   *
   * On the signalling channel rather than the media pipeline: a point is a few
   * bytes and needs to arrive promptly and in order, which is what this channel
   * already gives. Putting it through the encoder would mean a codec, a
   * keyframe and a jitter buffer for two floats.
   *
   * Coordinates are FRACTIONS of the shared surface. The sharer may be at
   * 3840x2160 and a viewer on a phone; pixels would land somewhere else on
   * every screen.
   *
   * `stroke_id` groups the points of one gesture so they draw as a line and
   * expire together. Strokes disappear on their own after five seconds, so
   * there is no erase and nothing to clean up if a sender vanishes mid-stroke.
   */
  | {
      kind: 'CallAnnotate';
      call_id: string;
      stroke_id: string;
      author: string;
      x: number;
      y: number;
    }
  /** Sent after a gap: the decoder cannot recover until a keyframe arrives. */
  | { kind: 'CallKeyframeRequest'; call_id: string; track: number }
  /** Periodic "still here". Absence of media frames cannot stand in for this:
   *  a muted participant with their camera off sends nothing and is present. */
  | {
      kind: 'CallHeartbeat';
      call_id: string;
      /** How OUR stream is arriving at the sender of this heartbeat.
       *
       * Carried here rather than on its own signal because a heartbeat already
       * goes to every present peer on a timer, which is exactly the cadence
       * quality feedback wants. Optional for wire compatibility: a peer that
       * predates it simply sends none, and the sender holds its current rung. */
      link?: 'good' | 'fair' | 'poor' | 'lost';
      /** This sender's media counts with the recipient, so each end can see both directions;
       *  see lib/call/call-media-stats. Optional for wire compatibility, as `link` is. */
      media?: PeerMediaReport;
      /** The connection to the recipient the sender's media session is on, as its agent names
       *  it; both ends of one connection name it the same (identity/binding-agreement.ts). */
      peer_connection?: string;
    };

/** Frames, by kind; a screen counts as video. */
export interface MediaCounts {
  audio: number;
  video: number;
}

/** How a browser plays a peer's sound: `blocked` waits for a tap, `suspended` is its audio graph. */
export type PlaybackState = 'playing' | 'paused' | 'blocked' | 'suspended' | 'none';

/** Cumulative since the call began: what the reporter sent to and received from its recipient. */
export interface PeerMediaReport {
  sent: MediaCounts;
  received: MediaCounts;
  playback: PlaybackState;
}

const PLAYBACK_STATES: readonly PlaybackState[] = ['playing', 'paused', 'blocked', 'suspended', 'none'];

function readCounts(value: unknown): MediaCounts | null {
  if (typeof value !== 'object' || value === null) return null;
  const { audio, video } = value as Record<string, unknown>;
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  return count(audio) && count(video) ? { audio, video } : null;
}

/** A heartbeat's media report, checked: it comes from another machine. */
export function readPeerMediaReport(value: unknown): PeerMediaReport | null {
  if (typeof value !== 'object' || value === null) return null;
  const v: Record<string, unknown> = value as Record<string, unknown>;
  const sent: MediaCounts | null = readCounts(v.sent);
  const received: MediaCounts | null = readCounts(v.received);
  const playback: PlaybackState | undefined = PLAYBACK_STATES.find((s: PlaybackState): boolean => s === v.playback);
  return sent && received && playback ? { sent, received, playback } : null;
}

export function isCallSignalPayload(payload: unknown): payload is CallSignalPayload {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'kind' in payload &&
    'call_id' in payload &&
    typeof (payload as { kind: unknown }).kind === 'string' &&
    (payload as { kind: string }).kind.startsWith('Call')
  );
}
