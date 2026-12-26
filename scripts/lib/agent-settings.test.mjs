/**
 * scripts/lib/agent-settings.py: every packaged agent's flags come from apps/macos-agent/Info.plist,
 * and the workspace origin and the tenant host suffix are ONE setting there -- the suffix is the
 * origin's host, dot-prefixed. A plist where the two disagree is refused before it reaches a
 * launcher, the installer or the release's launch asset.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL = join(ROOT, 'scripts', 'lib', 'agent-settings.py');
const PLIST = join(ROOT, 'apps', 'macos-agent', 'Info.plist');
const LAUNCHER = join(ROOT, 'packaging', 'linux', 'citadel-agent-launch.in');
const settings = (...args) => spawnSync('python3', [TOOL, ...args], { encoding: 'utf8', timeout: 30_000 });

function withDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-settings-'));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the production launcher carries production's origin and the suffix derived from it", () => {
  const r = settings(PLIST, 'render', LAUNCHER);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--allowed-origins 'https:\/\/work\.avarok\.net'/);
  assert.match(r.stdout, /--tenant-host-suffix '\.work\.avarok\.net'/);
  assert.equal(settings(PLIST, 'get', 'CitadelTenantHostSuffix').stdout.trim(), '.work.avarok.net');
});

test('the release launch asset carries the suffix, so an updating agent is given it', () => {
  const r = settings(PLIST, 'launch-asset', LAUNCHER);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).settings['--tenant-host-suffix'], '.work.avarok.net');
});

test("a plist whose suffix is not its origin's host is refused, whichever key is wrong", () => {
  withDir((dir) => {
    const source = readFileSync(PLIST, 'utf8');
    for (const [what, from, to] of [
      ['a suffix for another domain', '<string>.work.avarok.net</string>', '<string>.staging.avarok.net</string>'],
      ['an origin for another domain', '<string>https://work.avarok.net</string>', '<string>https://staging.avarok.net</string>'],
    ]) {
      assert.ok(source.includes(from), `the plist has ${from}`);
      const bad = join(dir, 'bad.plist');
      writeFileSync(bad, source.replace(from, to));
      for (const mode of [['render', LAUNCHER], ['launch-asset', LAUNCHER], ['get', 'CitadelAgentBind']]) {
        const r = settings(bad, ...mode);
        assert.equal(r.status, 1, `${what} was accepted by ${mode[0]}`);
        assert.match(r.stderr, /CitadelTenantHostSuffix .* is not its CitadelWorkspaceOrigin's host/);
      }
    }
  });
});

test('a missing or malformed suffix is refused', () => {
  withDir((dir) => {
    const source = readFileSync(PLIST, 'utf8');
    const missing = join(dir, 'missing.plist');
    writeFileSync(missing, source.replace(/\s*<key>CitadelTenantHostSuffix<\/key>\s*<string>[^<]*<\/string>/, ''));
    const r = settings(missing, 'get', 'CitadelWorkspaceOrigin');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no usable CitadelTenantHostSuffix/);
    for (const bad of ['work.avarok.net', '.net', ".work.avarok.net' x"]) {
      const file = join(dir, 'malformed.plist');
      writeFileSync(file, source.replace('<string>.work.avarok.net</string>', `<string>${bad}</string>`));
      assert.equal(settings(file, 'get', 'CitadelWorkspaceOrigin').status, 1, `accepted ${bad}`);
    }
  });
});
