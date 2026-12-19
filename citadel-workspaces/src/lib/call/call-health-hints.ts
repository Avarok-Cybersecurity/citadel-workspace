/**
 * What a call's health readout says in words, and whether "Fix audio" can act on it.
 *
 * Pure: a reading in, sentences out. Each hint names the direction that fails and whose end it
 * fails at, because "no audio" is useless to both people until it says which way and where.
 */
import type { CallHealthReading } from './call-health';
import type { MediaRates, PeerHealth, PlaybackState } from './call-media-stats';

export interface HealthHint {
  /** The peer the hint is about, or null for this end alone (the microphone). */
  peer: bigint | null;
  text: string;
  /** Whether this end's "Fix audio" (resume playback, rebuild the encoder) can help. */
  fixable: boolean;
}

/** Below this many audio frames a second a stream is not flowing; Opus sends fifty. */
const FLOWING: number = 5;

const flowing = (rates: MediaRates | null): boolean => (rates?.audio ?? 0) >= FLOWING;
const stopped = (rates: MediaRates | null): boolean => rates !== null && rates.audio === 0;
const silentPlayback = (state: PlaybackState | null | undefined): boolean =>
  state === 'blocked' || state === 'suspended' || state === 'paused';

function peerHints(p: PeerHealth, name: string, localPlayback: PlaybackState | undefined): HealthHint[] {
  const hints: HealthHint[] = [];
  if (flowing(p.sent) && stopped(p.theyReceive)) {
    hints.push({ peer: p.peer, fixable: true, text: `Your sound leaves this device, but ${name}'s app receives none of it. Press Fix audio; if it stays silent, copy the diagnostics.` });
  } else if (flowing(p.theyReceive) && silentPlayback(p.theirPlayback)) {
    hints.push({ peer: p.peer, fixable: false, text: `${name} receives your sound, but their browser is not playing it (${p.theirPlayback}). Ask ${name} to tap their call, or press Fix audio there.` });
  }
  const undecoded: boolean = flowing(p.received) && p.decodedAudio !== null && p.decodedAudio < FLOWING;
  if (undecoded) {
    hints.push({ peer: p.peer, fixable: true, text: `${name}'s sound arrives here but cannot be decoded${p.lastAudioDecodeError ? ` (${p.lastAudioDecodeError})` : ''}. Press Fix audio; if it stays silent, copy the diagnostics.` });
  } else if (flowing(p.received) && silentPlayback(localPlayback)) {
    hints.push({ peer: p.peer, fixable: true, text: `${name}'s sound is arriving, but this browser is not playing it (${localPlayback}). Press Fix audio.` });
  } else if (flowing(p.theySend) && stopped(p.received)) {
    hints.push({ peer: p.peer, fixable: false, text: `${name}'s app sends sound, but none of it reaches this device.` });
  }
  return hints;
}

export function healthHints(reading: CallHealthReading, nameOf: (peer: bigint) => string): HealthHint[] {
  const { snapshot } = reading;
  const hints: HealthHint[] = [];
  const sendingAudio: boolean = snapshot.peers.some((p: PeerHealth): boolean => flowing(p.sent));
  if (snapshot.audioEncodeErrors > 0 && !sendingAudio) {
    hints.push({ peer: null, fixable: true, text: `Your microphone is heard here but cannot be encoded (${snapshot.lastAudioEncodeError ?? 'unknown error'}), so nobody hears you. Press Fix audio.` });
  }
  for (const p of snapshot.peers) hints.push(...peerHints(p, nameOf(p.peer), reading.playback.get(p.peer)));
  return hints;
}
