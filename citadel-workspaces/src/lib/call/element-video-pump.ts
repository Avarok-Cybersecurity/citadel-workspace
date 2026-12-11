/**
 * Camera frames read from a <video> element, for browsers without MediaStreamTrackProcessor.
 *
 * Driven by a timer, not by animation frames: those stop while the page is hidden, and the other
 * person would be left looking at a frozen picture.
 */
import { debugLog } from '@/lib/debug-config';
import { FramePacer } from './frame-pacer';
import { VIDEO_PROFILE_MAIN } from './codec-support';

const FRAME_INTERVAL_MS: number = 1000 / VIDEO_PROFILE_MAIN.framerate;
/** Looked at twice a frame, so a new picture waits at most half of one. */
const POLL_MS: number = FRAME_INTERVAL_MS / 2;

/** Hand `onFrame` the pictures of `track` until the returned function is called. */
export function pumpCameraElement(track: MediaStreamTrack, onFrame: (frame: VideoFrame) => void): () => void {
  const video: HTMLVideoElement = document.createElement('video');
  video.srcObject = new MediaStream([track]);
  video.muted = true;
  // Without it an iPhone plays the element full screen.
  video.playsInline = true;
  void Promise.resolve(video.play()).catch((error: unknown): void => debugLog('Call', 'the camera element did not play', error));

  const pacer: FramePacer = new FramePacer(FRAME_INTERVAL_MS);
  let lastShown: number = -1;
  const timer: ReturnType<typeof setInterval> = setInterval((): void => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.currentTime === lastShown) return;
    const now: number = performance.now();
    if (!pacer.accept(now)) return;
    lastShown = video.currentTime;
    let frame: VideoFrame;
    try {
      frame = new VideoFrame(video, { timestamp: Math.round(now * 1000) });
    } catch (error) {
      // An element can lose its picture for a moment (the camera restarts); the next tick tries again.
      debugLog('Call', 'no camera picture to read yet', error);
      return;
    }
    onFrame(frame);
  }, POLL_MS);

  return (): void => {
    clearInterval(timer);
    video.srcObject = null;
  };
}
