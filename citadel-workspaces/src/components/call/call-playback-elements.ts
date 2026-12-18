/**
 * The <audio> element CallAudioHost plays each peer's sound in. Kept apart from call-playback.ts,
 * which reads the call's audio graph, so the host (mounted on every page) does not pull the audio
 * graph and the codec table into the landing chunk.
 */
const elements: Map<bigint, HTMLMediaElement> = new Map<bigint, HTMLMediaElement>();

/** CallAudioHost's element for `peer`, until the returned function is called. */
export function registerPlayback(peer: bigint, element: HTMLMediaElement): () => void {
  elements.set(peer, element);
  return (): void => {
    if (elements.get(peer) === element) elements.delete(peer);
  };
}

/** The element registered for `peer`, if any. */
export function playbackElement(peer: bigint): HTMLMediaElement | undefined {
  return elements.get(peer);
}

/** Every registered element. */
export function playbackElements(): HTMLMediaElement[] {
  return [...elements.values()];
}
