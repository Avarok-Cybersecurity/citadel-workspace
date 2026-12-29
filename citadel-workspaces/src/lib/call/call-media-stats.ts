/**
 * What a call's media is doing, in each direction, counted where it happens.
 *
 * A call that carries one direction and not the other looks healthy from both ends: each side
 * sees the other's tile, the timer runs, and the only evidence is a person saying "I can't hear
 * you". These counters are that evidence -- frames this tab handed to the agent for each peer,
 * frames each peer's agent delivered here, the microphone's level and format, and every audio
 * encoder failure -- and each peer's own counts arrive on its heartbeat (PeerMediaReport), so
 * "I send fifty a second and they receive none" is a line on the screen, not a guess.
 *
 * Pure: no clock (times are passed in), no I/O. The readout and the heartbeat read it.
 */
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';
import type { MediaCounts, PeerMediaReport, PlaybackState } from '@/types/call-signals';
import { NO_SILENCE_WATCHED, isNoSignal, isSustainedSilence, observeLevel, type SilenceRule, type SilenceWatch } from './silent-audio';

export type { MediaCounts, PeerMediaReport, PlaybackState };

export interface MicFormat {
  sampleRate: number;
  channels: number;
}

/** Frames a second, per kind; null until two readings exist to divide. */
export interface MediaRates {
  audio: number | null;
  video: number | null;
}

export interface PeerHealth {
  peer: bigint;
  /** What this tab handed to the agent for the peer. */
  sent: MediaRates;
  /** What the peer's frames arrived here at. */
  received: MediaRates;
  /** Of those, the audio frames the decoder turned into sound, a second. */
  decodedAudio: number | null;
  /** Whether the peer's decoded sound has stayed silent for the rule's window (silent-audio.ts). */
  soundSilent: boolean;
  /** Audio decoder failures for this peer since the call began. */
  audioDecodeErrors: number;
  lastAudioDecodeError: string | null;
  /** The peer's own word on our stream (its heartbeat); null from a peer that does not report. */
  theyReceive: MediaRates | null;
  /** The peer's word on its stream to us. */
  theySend: MediaRates | null;
  /** How the peer's browser plays what it receives from us. */
  theirPlayback: PlaybackState | null;
  /** Frames the agent refused instead of sending (send-refusal.ts): counted in `sent`, never sent. */
  sendRefusals: number;
  lastSendRefusal: string | null;
  /** Times the agent confirmed a media session with the peer: one, plus each time it was opened again. */
  sessionOpens: number;
  lastSessionOpenAt: number | null;
  /** Gaps the agent reported in the peer's stream since the call began. */
  gaps: number;
}

export interface HealthSnapshot {
  /** RMS of the last microphone block, 0..1: one block, so a pause between words reads near zero. */
  micLevel: number;
  /** The loudest microphone block since the previous snapshot (a second, for the readout). */
  micPeak: number;
  micFormat: MicFormat | null;
  /** Whether the microphone has delivered silence for the rule's window while this app had it on. */
  micSilent: boolean;
  /** Of that silence, the kind with nothing in it: every sample zero, which no microphone's noise floor is. */
  micNoSignal: boolean;
  audioEncodeErrors: number;
  lastAudioEncodeError: string | null;
  peers: PeerHealth[];
}

interface Reading { at: number; counts: MediaCounts }

const zero = (): MediaCounts => ({ audio: 0, video: 0 });

function kindOf(frameKind: number): keyof MediaCounts {
  return frameKind === CALL_KIND_AUDIO ? 'audio' : 'video';
}

function rate(previous: Reading | undefined, current: Reading): MediaRates {
  const seconds: number = previous === undefined ? 0 : (current.at - previous.at) / 1000;
  if (previous === undefined || seconds <= 0) return { audio: null, video: null };
  // A counter that went backwards is a peer that restarted its call: no rate, not a negative one.
  const per = (k: keyof MediaCounts): number | null =>
    current.counts[k] < previous.counts[k] ? null : (current.counts[k] - previous.counts[k]) / seconds;
  return { audio: per('audio'), video: per('video') };
}

export class CallMediaStats {
  constructor(private readonly silence: SilenceRule) {}

  private readonly sentTo: Map<bigint, MediaCounts> = new Map<bigint, MediaCounts>();
  private readonly receivedFrom: Map<bigint, MediaCounts> = new Map<bigint, MediaCounts>();
  private readonly lastFrame: Map<bigint, number> = new Map<bigint, number>();
  /** Audio frames decoded per peer, in `audio`; video is not counted here. */
  private readonly decodedFrom: Map<bigint, MediaCounts> = new Map<bigint, MediaCounts>();
  private readonly decodeErrors: Map<bigint, { count: number; last: string }> = new Map();
  /** The last two reports from each peer, oldest first. */
  private readonly reports: Map<bigint, Array<{ at: number; report: PeerMediaReport }>> = new Map();
  /** What each snapshot last read, so the next can compute a rate. */
  private readonly lastRead: Map<string, Reading> = new Map<string, Reading>();
  private micLevel: number = 0;
  private micFormat: MicFormat | null = null;
  private micSilence: SilenceWatch = NO_SILENCE_WATCHED;
  private micPeak: number = 0;
  private readonly decodedSilence: Map<bigint, SilenceWatch> = new Map<bigint, SilenceWatch>();
  private audioEncodeErrors: number = 0;
  private lastAudioEncodeError: string | null = null;
  private readonly sendRefusals: Map<bigint, { count: number; last: string }> = new Map();
  private readonly sessionOpens: Map<bigint, { count: number; lastAt: number }> = new Map();
  private readonly gaps: Map<bigint, number> = new Map<bigint, number>();

  frameSent(peer: bigint, frameKind: number): void {
    const counts: MediaCounts = this.sentTo.get(peer) ?? zero();
    counts[kindOf(frameKind)] += 1;
    this.sentTo.set(peer, counts);
  }

  frameReceived(peer: bigint, frameKind: number, at: number): void {
    const counts: MediaCounts = this.receivedFrom.get(peer) ?? zero();
    counts[kindOf(frameKind)] += 1;
    this.receivedFrom.set(peer, counts);
    this.lastFrame.set(peer, at);
  }

  /** When `peer`'s last frame arrived, or null before the first: presence, for call-liveness.ts. */
  lastFrameAt(peer: bigint): number | null { return this.lastFrame.get(peer) ?? null; }

  /** One decoded block from `peer`, with its level, or null where the level cannot be measured. */
  audioDecoded(peer: bigint, level: number | null, at: number): void {
    const counts: MediaCounts = this.decodedFrom.get(peer) ?? zero();
    counts.audio += 1;
    this.decodedFrom.set(peer, counts);
    // Whether the peer muted is theirs to announce, not ours to see in the sound; the hints weigh it.
    if (level !== null) this.decodedSilence.set(peer, observeLevel(this.decodedSilence.get(peer) ?? NO_SILENCE_WATCHED, level, at, false, this.silence));
  }

  audioDecodeFailed(peer: bigint, message: string): void {
    this.decodeErrors.set(peer, { count: (this.decodeErrors.get(peer)?.count ?? 0) + 1, last: message });
  }

  /** One microphone block; `appMuted` when this app's mute made it silent. */
  microphone(level: number, format: MicFormat, at: number, appMuted: boolean): void {
    this.micLevel = level;
    this.micPeak = Math.max(this.micPeak, level);
    this.micFormat = format;
    this.micSilence = observeLevel(this.micSilence, level, at, appMuted, this.silence);
  }

  audioEncodeFailed(message: string): void {
    this.audioEncodeErrors += 1;
    this.lastAudioEncodeError = message;
  }

  sendRefused(peer: bigint, message: string): void {
    this.sendRefusals.set(peer, { count: (this.sendRefusals.get(peer)?.count ?? 0) + 1, last: message });
  }

  sessionOpened(peer: bigint, at: number): void {
    this.sessionOpens.set(peer, { count: (this.sessionOpens.get(peer)?.count ?? 0) + 1, lastAt: at });
  }

  gapReported(peer: bigint): void {
    this.gaps.set(peer, (this.gaps.get(peer) ?? 0) + 1);
  }

  /** What we tell `peer` on our next heartbeat: cumulative, so a lost heartbeat costs nothing. */
  reportFor(peer: bigint, playback: PlaybackState): PeerMediaReport {
    return { sent: { ...(this.sentTo.get(peer) ?? zero()) }, received: { ...(this.receivedFrom.get(peer) ?? zero()) }, playback };
  }

  peerReported(peer: bigint, report: PeerMediaReport, at: number): void {
    const history: Array<{ at: number; report: PeerMediaReport }> = this.reports.get(peer) ?? [];
    history.push({ at, report });
    this.reports.set(peer, history.slice(-2));
  }

  /** Forget a peer who left. */
  forget(peer: bigint): void {
    this.sentTo.delete(peer);
    this.receivedFrom.delete(peer);
    this.lastFrame.delete(peer);
    this.decodedFrom.delete(peer);
    this.decodeErrors.delete(peer);
    this.decodedSilence.delete(peer);
    this.reports.delete(peer);
    this.sendRefusals.delete(peer);
    this.sessionOpens.delete(peer);
    this.gaps.delete(peer);
    for (const key of [...this.lastRead.keys()]) if (key.endsWith(`:${peer}`)) this.lastRead.delete(key);
  }

  snapshot(now: number): HealthSnapshot {
    const peers: Set<bigint> = new Set<bigint>([...this.sentTo.keys(), ...this.receivedFrom.keys(), ...this.reports.keys(), ...this.sessionOpens.keys()]);
    const micPeak: number = this.micPeak;
    this.micPeak = 0;
    return {
      micLevel: this.micLevel,
      micPeak,
      micFormat: this.micFormat,
      micSilent: isSustainedSilence(this.micSilence, now, this.silence),
      micNoSignal: isNoSignal(this.micSilence, now, this.silence),
      audioEncodeErrors: this.audioEncodeErrors,
      lastAudioEncodeError: this.lastAudioEncodeError,
      peers: [...peers].map((peer: bigint): PeerHealth => this.peerHealth(peer, now)),
    };
  }

  private peerHealth(peer: bigint, now: number): PeerHealth {
    const history: Array<{ at: number; report: PeerMediaReport }> = this.reports.get(peer) ?? [];
    const latest: { at: number; report: PeerMediaReport } | undefined = history.at(-1);
    const before: { at: number; report: PeerMediaReport } | undefined = history.length > 1 ? history[0] : undefined;
    const reported = (pick: (r: PeerMediaReport) => MediaCounts): MediaRates | null =>
      latest === undefined ? null : rate(before && { at: before.at, counts: pick(before.report) }, { at: latest.at, counts: pick(latest.report) });
    return {
      peer,
      sent: this.readRate(`sent:${peer}`, this.sentTo.get(peer), now),
      received: this.readRate(`received:${peer}`, this.receivedFrom.get(peer), now),
      decodedAudio: this.readRate(`decoded:${peer}`, this.decodedFrom.get(peer), now).audio,
      soundSilent: isSustainedSilence(this.decodedSilence.get(peer) ?? NO_SILENCE_WATCHED, now, this.silence),
      audioDecodeErrors: this.decodeErrors.get(peer)?.count ?? 0,
      lastAudioDecodeError: this.decodeErrors.get(peer)?.last ?? null,
      theyReceive: reported((r) => r.received),
      theySend: reported((r) => r.sent),
      theirPlayback: latest?.report.playback ?? null,
      sendRefusals: this.sendRefusals.get(peer)?.count ?? 0,
      lastSendRefusal: this.sendRefusals.get(peer)?.last ?? null,
      sessionOpens: this.sessionOpens.get(peer)?.count ?? 0,
      lastSessionOpenAt: this.sessionOpens.get(peer)?.lastAt ?? null,
      gaps: this.gaps.get(peer) ?? 0,
    };
  }

  private readRate(key: string, counts: MediaCounts | undefined, now: number): MediaRates {
    const current: Reading = { at: now, counts: { ...(counts ?? zero()) } };
    const rates: MediaRates = rate(this.lastRead.get(key), current);
    this.lastRead.set(key, current);
    return rates;
  }
}
