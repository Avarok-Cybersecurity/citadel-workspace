/**
 * What a call's health readout says in words, and what this end can do about it.
 *
 * Pure: a reading in, sentences out. Each hint names the direction that fails and whose end it
 * fails at, because "no audio" is useless to both people until it says which way and where.
 * One reading's hints are a candidate only: steady-hints.ts decides which are shown.
 */
import type { CallHealthReading } from './call-health';
import type { MediaRates, PeerHealth, PlaybackState } from './call-media-stats';

/** What this end can do: "Fix audio" (resume playback, rebuild the encoder), choose another microphone, or nothing. */
export type HintRemedy = 'fix-audio' | 'choose-microphone' | null;

export interface HealthHint {
  /** Which condition, and for whom: the same id from one reading to the next while it holds. */
  id: string;
  /** The peer the hint is about, or null for this end alone (the microphone). */
  peer: bigint | null;
  text: string;
  remedy: HintRemedy;
}

/** Who has muted in the app, by their own announcement; their silence is no fault. */
export interface MuteStates {
  peerMuted: (peer: bigint) => boolean;
}

/** Below this many audio frames a second a stream is not flowing; Opus sends fifty. */
const FLOWING: number = 5;

/** Says what is measured, not whose fault it is: the silence can come from the device or from this app's capture. */
export const SILENT_MICROPHONE_TEXT: string =
  "We can't hear your microphone. The call is connected, but no sound is coming from it. Try choosing your microphone again; if it stays silent, copy the diagnostics from Details.";

const flowing = (rates: MediaRates | null): boolean => (rates?.audio ?? 0) >= FLOWING;
const stopped = (rates: MediaRates | null): boolean => rates !== null && rates.audio === 0;
const silentPlayback = (state: PlaybackState | null | undefined): boolean =>
  state === 'blocked' || state === 'suspended' || state === 'paused';

function outboundHint(p: PeerHealth, name: string): HealthHint | null {
  if (flowing(p.sent) && stopped(p.theyReceive)) {
    return { id: `they-receive-none:${p.peer}`, peer: p.peer, remedy: 'fix-audio', text: `Your sound leaves this device, but ${name}'s app receives none of it. Press Fix audio; if it stays silent, copy the diagnostics.` };
  }
  if (flowing(p.theyReceive) && silentPlayback(p.theirPlayback)) {
    return { id: `their-playback:${p.peer}`, peer: p.peer, remedy: null, text: `${name} receives your sound, but their browser is not playing it (${p.theirPlayback}). Ask ${name} to tap their call, or press Fix audio there.` };
  }
  return null;
}

function inboundHint(p: PeerHealth, name: string, localPlayback: PlaybackState | undefined, muted: boolean): HealthHint | null {
  if (flowing(p.received) && p.decodedAudio !== null && p.decodedAudio < FLOWING) {
    return { id: `undecoded:${p.peer}`, peer: p.peer, remedy: 'fix-audio', text: `${name}'s sound arrives here but cannot be decoded${p.lastAudioDecodeError ? ` (${p.lastAudioDecodeError})` : ''}. Press Fix audio; if it stays silent, copy the diagnostics.` };
  }
  if (flowing(p.received) && silentPlayback(localPlayback)) {
    return { id: `our-playback:${p.peer}`, peer: p.peer, remedy: 'fix-audio', text: `${name}'s sound is arriving, but this browser is not playing it (${localPlayback}). Press Fix audio.` };
  }
  if (flowing(p.theySend) && stopped(p.received)) {
    return { id: `we-receive-none:${p.peer}`, peer: p.peer, remedy: null, text: `${name}'s app sends sound, but none of it reaches this device.` };
  }
  if (p.soundSilent && !muted && (p.decodedAudio ?? 0) >= FLOWING) {
    // Says what is measured here, not where it went wrong: their capture and the path between are both suspects.
    return { id: `their-sound-silent:${p.peer}`, peer: p.peer, remedy: null, text: `${name}'s sound arrives here, but it is silent. If they are talking, copy the diagnostics from Details.` };
  }
  return null;
}

export function healthHints(reading: CallHealthReading, nameOf: (peer: bigint) => string, mutes: MuteStates): HealthHint[] {
  const { snapshot } = reading;
  const hints: HealthHint[] = [];
  if (snapshot.micSilent) hints.push({ id: 'mic-silent', peer: null, remedy: 'choose-microphone', text: SILENT_MICROPHONE_TEXT });
  const sendingAudio: boolean = snapshot.peers.some((p: PeerHealth): boolean => flowing(p.sent));
  if (snapshot.audioEncodeErrors > 0 && !sendingAudio) {
    hints.push({ id: 'mic-unencoded', peer: null, remedy: 'fix-audio', text: `Your microphone is heard here but cannot be encoded (${snapshot.lastAudioEncodeError ?? 'unknown error'}), so nobody hears you. Press Fix audio.` });
  }
  for (const p of snapshot.peers) {
    const name: string = nameOf(p.peer);
    for (const hint of [outboundHint(p, name), inboundHint(p, name, reading.playback.get(p.peer), mutes.peerMuted(p.peer))]) {
      if (hint !== null) hints.push(hint);
    }
  }
  return hints;
}
