// Runs the sign-agent-release action's own step (read from action.yml, so the test cannot drift
// from what ships) against a fake release-sign tool and a dist/ laid out as the sign job gets it.
// An asset that does not match the checksum its producing job wrote is refused before anything
// is signed: download-artifact can exit 0 with a download cut short (run 48121784268), and a short
// file signed here would publish a signature its downloaded asset then fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ACTION = new URL('../../.github/actions/sign-agent-release/action.yml', import.meta.url);

/** The `run: |` block of the action's one step, de-indented. */
function stepScript() {
  const lines = readFileSync(ACTION, 'utf8').split('\n');
  const at = lines.findIndex((l) => /^\s+run: \|\s*$/.test(l));
  assert.ok(at > 0, 'sign-agent-release has no `run: |` step');
  const indent = lines[at + 1].length - lines[at + 1].trimStart().length;
  const body = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

const ASSETS = [
  'citadel-agent-macos-arm64.tar.gz', 'citadel-agent-macos-x64.tar.gz', 'citadel-agent-linux-x64.tar.gz',
  'citadel-agent-windows-x64.zip', 'Citadel-Agent.dmg', 'citadel-agent-linux-x64.deb',
  'Citadel-Agent-x86_64.AppImage', 'Citadel-Agent-x64.msi',
];

/** Runs the step in a fresh dir; `damage(dist)` edits dist/ after the checksums are written. */
function runStep(damage = () => {}) {
  const work = mkdtempSync(join(tmpdir(), 'sign-step-'));
  try {
    const dist = join(work, 'dist');
    mkdirSync(dist);
    for (const name of ASSETS) {
      const bytes = `${name} contents\n`.repeat(64);
      writeFileSync(join(dist, name), bytes);
      writeFileSync(join(dist, `${name}.sha256`), `${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`);
    }
    writeFileSync(join(dist, 'citadel-agent-launch.json'), '{}\n');
    damage(dist);
    const tool = join(work, 'release-sign');
    writeFileSync(tool, '#!/usr/bin/env bash\necho "$1" >>"$CALLS"\n');
    chmodSync(tool, 0o755);
    const script = join(work, 'step.sh');
    writeFileSync(script, stepScript());
    const calls = join(work, 'calls');
    writeFileSync(calls, '');
    const run = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', script], {
      cwd: work,
      encoding: 'utf8',
      env: { ...process.env, PUBLISHES: 'false', TAG: '', VERSION: '9.9.9', MLDSA_KEY: '', TOOL: tool, EMBEDDED: '', CALLS: calls },
    });
    return { code: run.status, out: run.stdout + run.stderr, calls: readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

test('whole assets are signed and verified', () => {
  const { code, calls, out } = runStep();
  assert.equal(code, 0, out);
  assert.deepEqual(calls, ['keygen', 'sign', 'verify']);
});

test('an asset cut short is refused before anything is signed', () => {
  const { code, calls, out } = runStep((dist) => {
    const file = join(dist, 'Citadel-Agent.dmg');
    writeFileSync(file, readFileSync(file).subarray(0, 100));
  });
  assert.notEqual(code, 0, out);
  assert.ok(!calls.includes('sign'), `signed anyway: ${calls.join(', ')}`);
  assert.match(out, /Citadel-Agent\.dmg/);
});

test('a checksum whose asset never arrived is refused before anything is signed', () => {
  const { code, calls, out } = runStep((dist) => rmSync(join(dist, 'Citadel-Agent-x64.msi')));
  assert.notEqual(code, 0, out);
  assert.ok(!calls.includes('sign'), `signed anyway: ${calls.join(', ')}`);
});
