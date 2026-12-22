/**
 * Drives captured frames into the encoders.
 *
 * Without this nothing ever calls encode: capture produces a MediaStream, the
 * encoder consumes VideoFrame and AudioData objects, and something has to pull
 * one into the other every frame. A call missing this looks completely healthy —
 * both sides connect, tiles render, the timer ticks — and not one frame is sent.
 */

import { pumpCameraElement } from './element-video-pump';
import { pumpMicrophone } from './worklet-audio/worklet-capture';
import { trackProcessor } from './track-transforms';
import { debugLog } from '@/lib/debug-config';
import type { TrackProcessorCtor } from '@/lib/call/track-transforms';

export interface CapturePumpCallbacks {
  onVideoFrame: (frame: VideoFrame, isKeyframe: boolean) => void;
  onAudioData: (data: AudioData) => void;
}

/**
 * Pull frames off a shared screen until stopped.
 *
 * Its own pump rather than a second stream through the main one: the screen
 * starts and stops many times during a call while the camera and microphone run
 * throughout, and a pump that owns both would have to tear down the wrong half.
 * Video only -- see captureScreen for why system audio is asked for and never
 * depended on.
 */
export class ScreenPump {
  private stopped: boolean = false;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly onFrame: (frame: VideoFrame) => void) {}

  start(stream: MediaStream): void {
    const Processor: ReturnType<typeof trackProcessor> = trackProcessor();
    const track: MediaStreamTrack | undefined = stream.getVideoTracks()[0];
    if (!track) return;

    if (!Processor) {
      // No MediaStreamTrackProcessor: the canvas fallback the camera uses reads
      // a <video> element, and a screen at 1920x1080 through a canvas copy per
      // frame costs more than it is worth. Sharing is refused up front by
      // `canShareScreen` instead of half-working here.
      debugLog('Call', 'no MediaStreamTrackProcessor; screen cannot be captured here');
      return;
    }

    const reader: ReadableStreamDefaultReader<VideoFrame | AudioData> =
      new Processor({ track }).readable.getReader();
    this.cleanups.push((): void => void reader.cancel().catch((): void => {}));
    void (async (): Promise<void> => {
      while (!this.stopped) {
        const { done, value } = await reader
          .read()
          .catch((): { done: boolean; value: undefined } => ({ done: true, value: undefined }));
        if (done || !value) break;
        if (this.stopped) {
          (value as VideoFrame).close();
          break;
        }
        this.onFrame(value as VideoFrame);
      }
    })();
  }

  stop(): void {
    this.stopped = true;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }
}



/**
 * Pull frames off a local stream until stopped.
 *
 * MediaStreamTrackProcessor is the efficient path — it hands over the decoded
 * frame the browser already has. Where it is missing (Firefox, Safari, every
 * iPhone browser) the camera is read from a <video> element and the microphone
 * through an audio worklet.
 */
export class CapturePump {
  private stopped: boolean = false;
  private readonly cleanups: Array<() => void> = [];
  /** The microphone's half on its own, so another microphone can take its place mid-call. */
  private audioCleanup: (() => void) | null = null;

  constructor(private readonly callbacks: CapturePumpCallbacks) {}

  start(stream: MediaStream): void {
    const Processor: TrackProcessorCtor | null = trackProcessor();

    const videoTrack: MediaStreamTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      if (Processor) {
        this.cleanups.push(this.pumpTrack(new Processor({ track: videoTrack }).readable, (frame) =>
          this.callbacks.onVideoFrame(frame as VideoFrame, false),
        ));
      } else {
        this.cleanups.push(pumpCameraElement(videoTrack, (frame) => this.callbacks.onVideoFrame(frame, false)));
      }
    }

    const audioTrack: MediaStreamTrack | undefined = stream.getAudioTracks()[0];
    if (audioTrack) this.replaceAudio(audioTrack);
  }

  /** Pump `track` as the microphone from now on, releasing the one it replaces. */
  replaceAudio(track: MediaStreamTrack): void {
    if (this.stopped) return;
    this.audioCleanup?.();
    const Processor: TrackProcessorCtor | null = trackProcessor();
    this.audioCleanup = Processor
      ? this.pumpTrack(new Processor({ track }).readable, (data) => this.callbacks.onAudioData(data as AudioData))
      : pumpMicrophone(track, this.callbacks.onAudioData);
  }

  private pumpTrack(
    readable: ReadableStream<VideoFrame | AudioData>,
    handle: (chunk: VideoFrame | AudioData) => void,
  ): () => void {
    const reader: ReturnType<typeof readable.getReader> = readable.getReader();
    let cancelled: boolean = false;
    const cancel = (): void => {
      cancelled = true;
      void reader.cancel().catch(() => undefined);
    };

    const loop = async (): Promise<void> => {
      while (!this.stopped && !cancelled) {
        const { done, value } = await reader.read();
        if (done || !value) return;
        if (this.stopped || cancelled) {
          // Closed rather than handed on: frames are scarce GPU handles, and
          // one delivered after teardown would never be released.
          value.close();
          return;
        }
        handle(value);
      }
    };

    void loop().catch((error) => debugLog('Call', 'capture pump ended', error));
    return cancel;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    this.audioCleanup?.();
    this.audioCleanup = null;
  }
}
