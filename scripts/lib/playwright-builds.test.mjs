import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installedEntry, pinnedBuilds } from './playwright-builds.mjs';

const BROWSERS = JSON.stringify({
  browsers: [
    { name: 'chromium', revision: '1217', installByDefault: true },
    { name: 'chromium-headless-shell', revision: '1217', installByDefault: true },
    { name: 'chromium-tip-of-tree', revision: '1417', installByDefault: false },
    { name: 'firefox', revision: '1511', installByDefault: true },
    { name: 'webkit', revision: '2359', installByDefault: true, revisionOverrides: { 'mac14-arm64': '2251' } },
    { name: 'ffmpeg', revision: '1011', installByDefault: true },
  ],
});

test('the pinned builds are the default-install browsers, by Playwright directory name', () => {
  assert.deepEqual(pinnedBuilds(BROWSERS), [
    'chromium-1217', 'chromium_headless_shell-1217', 'ffmpeg-1011', 'firefox-1511', 'webkit-2251', 'webkit-2359',
  ]);
});

const pinned = pinnedBuilds(BROWSERS);
const installed = ['chromium-1217', 'chromium_headless_shell-1217', 'ffmpeg-1011', 'firefox-1511', 'webkit-2359'];

test('another session installing an unrelated build leaves the entry as it was', () => {
  const before = installedEntry(pinned, installed);
  assert.equal(installedEntry(pinned, [...installed, 'chromium-1255', 'chromium_headless_shell-1255', 'mcp-chrome-1282758']), before);
  assert.equal(installedEntry(pinned, installed.filter((n) => n !== 'webkit-2359').concat('webkit-2359')), before, 'order is not an input');
});

test('a pinned build appearing or disappearing changes the entry', () => {
  const before = installedEntry(pinned, installed);
  assert.notEqual(installedEntry(pinned, installed.filter((n) => n !== 'chromium_headless_shell-1217')), before);
  assert.notEqual(installedEntry(pinned, [...installed, 'webkit-2251']), before);
});

test('a missing browsers.json or cache is named, not guessed', () => {
  assert.equal(installedEntry([], installed), 'no pinned builds');
  assert.match(installedEntry(pinned, []), /^chromium-1217:absent,/);
});
