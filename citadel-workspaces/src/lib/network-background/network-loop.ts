/**
 * When the network background moves, and the frame loop that moves it.
 *
 * It moves only under the Full motion tier (Lite keeps only cross-fades and Off is still, and an OS
 * request for reduced motion is already Off by then: lib/motion-tier.ts), only while the page is
 * visible and the layer is on screen, and only while it is cheap: a frame whose work takes more
 * than SLOW_FRAME_MS, SLOW_FRAMES_IN_A_ROW times running, leaves a still picture for the rest of
 * the layer's life. Whenever it is not moving, no frame is requested at all.
 *
 * The frame clock and the drawing are passed in, so the rules run under a scripted clock in tests;
 * the browser's are wired in components/ui/network-background.tsx.
 */
import type { MotionTier } from '@/lib/motion-tier';

export const SLOW_FRAME_MS: number = 12;
export const SLOW_FRAMES_IN_A_ROW: number = 5;

export interface LoopConditions {
  motion: MotionTier;
  hidden: boolean;
  onScreen: boolean;
}

export interface FrameHost {
  requestFrame: (callback: (now: number) => void) => number;
  cancelFrame: (handle: number) => void;
  /** A clock for measuring a frame's own work, in ms. */
  now: () => number;
}

export interface LoopScene {
  step: (elapsedMs: number) => void;
  draw: () => void;
}

export function loopShouldRun(conditions: LoopConditions, tooSlow: boolean): boolean {
  return conditions.motion === 'full' && !conditions.hidden && conditions.onScreen && !tooSlow;
}

/** The run of slow frames after one more frame that took `workMs`. */
export function slowStreakAfter(streak: number, workMs: number): number {
  return workMs > SLOW_FRAME_MS ? streak + 1 : 0;
}

export interface NetworkLoop {
  update: (conditions: Partial<LoopConditions>) => void;
  /** Draws the current picture once, moving or not (after a resize or a theme change). */
  redraw: () => void;
  isRunning: () => boolean;
  dispose: () => void;
}

export function createNetworkLoop(host: FrameHost, scene: LoopScene, initial: LoopConditions): NetworkLoop {
  let conditions: LoopConditions = initial;
  let handle: number | null = null;
  let lastTime: number | null = null;
  let slowStreak: number = 0;
  let tooSlow: boolean = false;
  let disposed: boolean = false;

  const stop = (): void => {
    if (handle !== null) host.cancelFrame(handle);
    handle = null;
    lastTime = null;
  };

  const frame = (time: number): void => {
    handle = null;
    const started: number = host.now();
    scene.step(lastTime === null ? 0 : time - lastTime);
    scene.draw();
    lastTime = time;
    slowStreak = slowStreakAfter(slowStreak, host.now() - started);
    if (slowStreak >= SLOW_FRAMES_IN_A_ROW) tooSlow = true;
    reconcile();
  };

  const reconcile = (): void => {
    const run: boolean = !disposed && loopShouldRun(conditions, tooSlow);
    if (!run) { stop(); return; }
    if (handle === null) handle = host.requestFrame(frame);
  };

  scene.draw();
  reconcile();

  return {
    update: (next: Partial<LoopConditions>): void => {
      conditions = { ...conditions, ...next };
      reconcile();
    },
    redraw: (): void => { if (!disposed) scene.draw(); },
    isRunning: (): boolean => handle !== null,
    dispose: (): void => {
      disposed = true;
      stop();
    },
  };
}
