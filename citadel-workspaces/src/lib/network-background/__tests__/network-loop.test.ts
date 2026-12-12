/**
 * When the network moves: only under Full motion, only while visible and on screen, and only while
 * its frames are cheap. A scripted frame host stands in for requestAnimationFrame and the clock:
 * the rules are what is under test, not the browser's scheduler.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createNetworkLoop, loopShouldRun, slowStreakAfter, SLOW_FRAME_MS, SLOW_FRAMES_IN_A_ROW, type FrameHost, type LoopConditions, type NetworkLoop } from '../network-loop';

class ScriptedFrames implements FrameHost {
  pending: Map<number, (now: number) => void> = new Map();
  cancelled: number[] = [];
  clock: number = 0;
  workMs: number = 1;
  private next: number = 1;
  requestFrame = (callback: (now: number) => void): number => { const id: number = this.next++; this.pending.set(id, callback); return id; };
  cancelFrame = (handle: number): void => { this.cancelled.push(handle); this.pending.delete(handle); };
  now = (): number => this.clock;
  /** Runs the frames requested so far, 16ms apart (the scene's draw spends `workMs` of each). */
  tick(): void {
    const due: [number, (now: number) => void][] = [...this.pending];
    this.pending.clear();
    for (const [, callback] of due) {
      const at: number = this.clock;
      callback(at);
      this.clock = at + 16;
    }
  }
}

const RUNNING: LoopConditions = { motion: 'full', hidden: false, onScreen: true };

describe('loop rules', () => {
  it('runs only under Full, visible and on screen, and not once too slow', () => {
    expect(loopShouldRun(RUNNING, false)).toBe(true);
    expect(loopShouldRun({ ...RUNNING, motion: 'off' }, false)).toBe(false);
    expect(loopShouldRun({ ...RUNNING, motion: 'lite' }, false)).toBe(false);
    expect(loopShouldRun({ ...RUNNING, hidden: true }, false)).toBe(false);
    expect(loopShouldRun({ ...RUNNING, onScreen: false }, false)).toBe(false);
    expect(loopShouldRun(RUNNING, true)).toBe(false);
  });

  it('counts a run of slow frames and resets it on a fast one', () => {
    expect(slowStreakAfter(2, SLOW_FRAME_MS + 1)).toBe(3);
    expect(slowStreakAfter(2, SLOW_FRAME_MS)).toBe(0);
  });
});

describe('the frame loop', () => {
  let frames: ScriptedFrames;
  let draws: number;
  let steps: number[];
  const scene = (): { step: (ms: number) => void; draw: () => void } => ({
    step: (ms: number): void => { steps.push(ms); },
    draw: (): void => { draws += 1; frames.clock += frames.workMs; },
  });
  beforeEach(() => { frames = new ScriptedFrames(); draws = 0; steps = []; });

  it('under reduced motion draws one still frame and requests none', () => {
    const loop: NetworkLoop = createNetworkLoop(frames, scene(), { ...RUNNING, motion: 'off' });
    expect(draws).toBe(1);
    expect(frames.pending.size).toBe(0);
    expect(loop.isRunning()).toBe(false);
  });

  it('moves under Full, stops while hidden, and resumes without a jump', () => {
    const loop: NetworkLoop = createNetworkLoop(frames, scene(), RUNNING);
    frames.tick(); frames.tick();
    expect(steps).toEqual([0, 16]);
    loop.update({ hidden: true });
    expect(frames.pending.size).toBe(0);
    expect(loop.isRunning()).toBe(false);
    loop.update({ hidden: false });
    frames.tick();
    expect(steps[2]).toBe(0);
    expect(loop.isRunning()).toBe(true);
  });

  it('stops when scrolled off screen or switched to Off mid-run', () => {
    const loop: NetworkLoop = createNetworkLoop(frames, scene(), RUNNING);
    loop.update({ onScreen: false });
    expect(frames.pending.size).toBe(0);
    loop.update({ onScreen: true });
    expect(frames.pending.size).toBe(1);
    loop.update({ motion: 'off' });
    expect(frames.pending.size).toBe(0);
  });

  it('leaves a still frame for good after several slow frames in a row', () => {
    const loop: NetworkLoop = createNetworkLoop(frames, scene(), RUNNING);
    frames.workMs = SLOW_FRAME_MS + 2;
    for (let i: number = 0; i < SLOW_FRAMES_IN_A_ROW; i += 1) frames.tick();
    expect(loop.isRunning()).toBe(false);
    frames.workMs = 1;
    loop.update({ hidden: true }); loop.update({ hidden: false });
    expect(loop.isRunning()).toBe(false);
  });

  it('keeps going through slow frames that are not consecutive', () => {
    const loop: NetworkLoop = createNetworkLoop(frames, scene(), RUNNING);
    for (let i: number = 0; i < SLOW_FRAMES_IN_A_ROW * 2; i += 1) {
      frames.workMs = i % 2 === 0 ? SLOW_FRAME_MS + 2 : 1;
      frames.tick();
    }
    expect(loop.isRunning()).toBe(true);
  });

  it('cancels its pending frame on dispose and never asks again', () => {
    const loop: NetworkLoop = createNetworkLoop(frames, scene(), RUNNING);
    const pending: number | undefined = [...frames.pending.keys()][0];
    loop.dispose();
    expect(frames.cancelled).toEqual([pending]);
    loop.update({ hidden: false });
    loop.redraw();
    expect(frames.pending.size).toBe(0);
    expect(draws).toBe(1);
  });
});
