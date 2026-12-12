// What counts as a flicker in a recorded page load: text painted that the settled screen does not
// show, and text that moved once painted. The frames are plain data, as the in-page recorder logs them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseFrames } from './paint-frames.mjs';

const at = (x, y) => ({ x, y });
const frame = (t, ...texts) => ({ t, texts: texts.map(([text, x, y]) => ({ text, ...at(x, y) })) });

test('a page that paints only its final screen, however it builds up, has no flicker', () => {
  const frames = [frame(10), frame(40, ['Sign In', 10, 20]), frame(90, ['Sign In', 10, 20], ['Settings', 10, 60])];
  const result = analyseFrames(frames, { allowed: [] });
  assert.deepEqual(result.final, ['Sign In', 'Settings']);
  assert.deepEqual(result.foreign, []);
  assert.deepEqual(result.shifts, []);
});

test('text painted and then replaced is named with when it was on screen', () => {
  const frames = [frame(5), frame(30, ['Citadel Workspace: an open-source workspace', 24, 40]), frame(200), frame(240, ['Sign In', 10, 20])];
  const result = analyseFrames(frames, { allowed: [] });
  assert.deepEqual(result.foreign, [{ text: 'Citadel Workspace: an open-source workspace', from: 30, until: 200 }]);
});

test('the one allowed loading state is not a flicker; any other text still is', () => {
  const frames = [frame(10, ['Opening your workspace…', 0, 0]), frame(50, ['Loading…', 0, 0]), frame(90, ['Inbox', 0, 0])];
  const result = analyseFrames(frames, { allowed: ['Opening your workspace…'] });
  assert.deepEqual(result.foreign, [{ text: 'Loading…', from: 50, until: 90 }]);
});

test('text that moves once painted is a layout shift; a move under 2 px is rounding', () => {
  const frames = [frame(10, ['Sign In', 10, 20]), frame(20, ['Sign In', 11, 21]), frame(30, ['Sign In', 10, 116])];
  const result = analyseFrames(frames, { allowed: [] });
  assert.deepEqual(result.shifts, [{ text: 'Sign In', t: 30, from: at(11, 21), to: at(10, 116) }]);
});

test('repeated text is told apart by its order on the screen', () => {
  const frames = [frame(10, ['Settings', 0, 0], ['Settings', 0, 50]), frame(20, ['Settings', 0, 0], ['Settings', 0, 50])];
  assert.deepEqual(analyseFrames(frames, { allowed: [] }).shifts, []);
});

test('a recording with no frames cannot pass: there is nothing to judge', () => {
  assert.throws(() => analyseFrames([], { allowed: [] }), /no frames/);
});
