/**
 * The Insertable Streams constructors: the direct way between a media track and the codecs, where
 * the browser has it (Chromium). Everything that needs one asks here; the ways round their absence
 * are `element-video-pump` and `worklet-audio/`.
 */

export interface TrackProcessorCtor {
  new (init: { track: MediaStreamTrack }): { readable: ReadableStream<VideoFrame | AudioData> };
}

export interface TrackGeneratorCtor {
  new (init: { kind: 'video' | 'audio' }): MediaStreamTrack & {
    writable: WritableStream<VideoFrame | AudioData>;
  };
}

export function trackProcessor(): TrackProcessorCtor | null {
  const ctor: TrackProcessorCtor | undefined = (globalThis as { MediaStreamTrackProcessor?: TrackProcessorCtor })
    .MediaStreamTrackProcessor;
  return typeof ctor === 'function' ? ctor : null;
}

export function trackGenerator(): TrackGeneratorCtor | null {
  const ctor: TrackGeneratorCtor | undefined = (globalThis as { MediaStreamTrackGenerator?: TrackGeneratorCtor })
    .MediaStreamTrackGenerator;
  return typeof ctor === 'function' ? ctor : null;
}
