/**
 * Whether each peer's sound is actually playing in this browser, and the means to make it.
 *
 * Decoded sound ends in an <audio> element (CallAudioHost) and, where the browser has no track
 * transforms, first in the call's own AudioContext. Either can sit silent with frames arriving:
 * an element whose play() was refused until a tap, a context the browser started suspended. The
 * call's health readout reads this, and so does the heartbeat that tells the peer.
 */
import { soundAwaitsTap } from './call-stage-presence';
import { callAudioState, resumeCallAudio } from '@/lib/call/worklet-audio/call-audio-context';
import type { PlaybackState } from '@/lib/call/call-media-stats';
import { warnLog } from '@/lib/debug-config';

const elements: Map<bigint, HTMLMediaElement> = new Map<bigint, HTMLMediaElement>();

/** CallAudioHost's element for `peer`, until the returned function is called. */
export function registerPlayback(peer: bigint, element: HTMLMediaElement): () => void {
  elements.set(peer, element);
  return (): void => {
    if (elements.get(peer) === element) elements.delete(peer);
  };
}

export function playbackOf(peer: bigint): PlaybackState {
  const element: HTMLMediaElement | undefined = elements.get(peer);
  if (element === undefined) return 'none';
  if (soundAwaitsTap.get()) return 'blocked';
  const context: AudioContextState | null = callAudioState();
  if (context !== null && context !== 'running') return 'suspended';
  return element.paused || element.muted ? 'paused' : 'playing';
}

/** Run the audio graph and play every peer's element; meant for a press, which counts as a gesture. */
export async function resumePlayback(): Promise<void> {
  await resumeCallAudio().catch((error: unknown): void => warnLog('Call', 'the call audio graph stays suspended:', error));
  await Promise.all([...elements.values()].map(async (element: HTMLMediaElement): Promise<void> => {
    element.muted = false;
    await element.play().catch((error: unknown): void => warnLog('Call', 'call sound did not start:', error));
  }));
  if ([...elements.values()].every((element: HTMLMediaElement): boolean => !element.paused)) soundAwaitsTap.set(false);
}
