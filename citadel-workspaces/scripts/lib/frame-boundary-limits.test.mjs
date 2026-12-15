// Run: node --test scripts/lib/frame-boundary-limits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeOnly, frameBoundaryLimits } from './frame-boundary-limits.mjs';

test('the limit that failed release #442 is found', () => {
  const found = frameBoundaryLimits('const MAX_LONG = 0.05;\nconst MAX_P95_MS = 16.8;\n');
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 2);
  assert.match(found[0].why, /16\.8 is within 1 ms of one frame at 60 Hz \(16\.67 ms\)/);
});

test('a frame period worked out by hand is found, at any display rate a screen has', () => {
  assert.match(frameBoundaryLimits('const FRAME_MS = 1000 / 60;')[0].why, /works out a 60 Hz frame itself/);
  assert.equal(frameBoundaryLimits('const f = 1000/120;').length, 1);
  assert.equal(frameBoundaryLimits('if (ms > 8.5) fail();').length, 1, '8.5 ms beside 120 Hz');
  assert.equal(frameBoundaryLimits('if (frame.duration > 33.4) fail();').length, 1, '33.4 ms beside 30 Hz');
  assert.equal(frameBoundaryLimits('ok = share <= MAX_LONG && at(0.95) <= 16.8; // p95').length, 0, 'a bare comparison names no time...');
  assert.equal(frameBoundaryLimits('ok = p95 <= 16.8;').length, 1, '...and one that names its statistic does');
});

test('numbers that are not frame limits are left alone', () => {
  for (const line of [
    'const MAX_LONG = 0.05;', 'await page.waitForTimeout(1000);', 'const perSecond = 1000 / elapsed;',
    'assert.ok(m.heading <= 17);', "const version = '16.8';", 'const ratio = 4.5;', 'const budgetMs = 250.5;', 'const kb = bytes / 1024;',
    'const MIN_LABEL_PX = 7.5;', 'setInterval(draw, 1000 / 30);',
  ]) assert.deepEqual(frameBoundaryLimits(line), [], line);
});

test('prose is not code: a comment or a message may name the number', () => {
  const source = '/** ONLYOFFICE held p95 16.8 ms. */\n// one frame is 16.7 ms\nconsole.log(`limit 16.67`);\nconst url = "http://x/16.7";\n';
  assert.deepEqual(frameBoundaryLimits(source), []);
  assert.equal(codeOnly(source).split('\n').length, source.split('\n').length, 'line numbers survive');
});
