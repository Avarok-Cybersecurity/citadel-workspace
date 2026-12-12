/** The camera fallback sent every display refresh: 60 to 120 pictures a second to a 30 a second encoder. */
import { describe, it, expect } from 'vitest';
import { FramePacer } from '../frame-pacer';

const accepted = (sourceHz: number, seconds: number): number => {
  const pacer: FramePacer = new FramePacer(1000 / 30);
  let count: number = 0;
  for (let i: number = 0; i < sourceHz * seconds; i++) if (pacer.accept((i * 1000) / sourceHz)) count++;
  return count;
};

describe('FramePacer', () => {
  it.each([60, 75, 120])('holds a %i Hz source to about 30 a second', (hz: number) => {
    expect(accepted(hz, 10)).toBeGreaterThan(290);
    expect(accepted(hz, 10)).toBeLessThanOrEqual(301);
  });

  it('passes a slower source whole, and does not burst after a pause', () => {
    expect(accepted(15, 10)).toBe(150);
    const pacer: FramePacer = new FramePacer(1000 / 30);
    pacer.accept(0);
    expect(pacer.accept(5000)).toBe(true);
    expect(pacer.accept(5001)).toBe(false);
  });
});
