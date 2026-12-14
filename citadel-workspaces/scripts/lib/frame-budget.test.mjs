// A frame gate is decided by missed vsyncs, never by jitter around one (frame-budget.mjs).
// Run: node --test scripts/lib/frame-budget.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JITTER_MS, framePeriodMs, isLongFrame, paceVerdict } from './frame-budget.mjs';

const BUDGET = { hz: 60, maxLongShare: 0.05 };
const FRAME = framePeriodMs(60);
/** `count` frames that met their vsync, each read `offsets[i % n]` ms away from the period. */
const met = (count, offsets) => Array.from({ length: count }, (_, i) => FRAME + offsets[i % offsets.length]);

test('the merge-queue reading that failed release #442 passes: 4 of 747 frames dropped, p95 a hair over 16.8 ms', () => {
  // Run 49232947588: 0.5% long frames (limit 5%) and "p95 16.8 ms (limit 16.8)". Most frames
  // met their vsync; rAF read more than one in twenty of them 0.14 ms late.
  const frames = [...met(743, [-0.2, -0.1, 0, 0.05, 0.1, 0.14, 0.14, 0.14, 0.14, 0.14]), ...Array(4).fill(2 * FRAME)];
  const verdict = paceVerdict(frames, BUDGET);
  assert.ok(verdict.p95 > 16.8, `this reading is past the old raw limit: p95 ${verdict.p95}`);
  assert.equal(verdict.long, 4);
  assert.deepEqual(verdict.why, []);
  assert.equal(verdict.ok, true);
});

test('jitter alone never decides: the same pace read early or late gives the same verdict', () => {
  for (const drift of [-0.9 * JITTER_MS, -0.3, 0, 0.3, 0.9 * JITTER_MS]) {
    assert.equal(paceVerdict(met(600, [drift]), BUDGET).ok, true, `every frame read ${drift} ms from its vsync`);
  }
});

test('too many missed vsyncs fail on the share', () => {
  const verdict = paceVerdict([...met(552, [0]), ...Array(48).fill(2 * FRAME)], BUDGET);
  assert.equal(verdict.ok, false);
  assert.match(verdict.why.join('; '), /8\.0% of frames missed their vsync \(limit 5%\)/);
});

test('a p95 frame that missed its vsync fails, though few frames were a whole frame late', () => {
  // 6.7% of frames at 18 ms: each missed its vsync by more than the jitter.
  const verdict = paceVerdict([...met(560, [0]), ...Array(40).fill(18)], { hz: 60, maxLongShare: 0.10 });
  assert.equal(verdict.ok, false);
  assert.match(verdict.why.join('; '), /the p95 frame missed its vsync \(18\.00 ms, limit 17\.67\)/);
});

test('the rule follows the display: a 120 Hz frame is long past 9.33 ms', () => {
  assert.equal(isLongFrame(9.3, 120), false);
  assert.equal(isLongFrame(9.4, 120), true);
  assert.equal(isLongFrame(16.7, 60), false);
});

test('no frames is not a pass', () => {
  assert.throws(() => paceVerdict([], BUDGET), /no frames were measured/);
});
