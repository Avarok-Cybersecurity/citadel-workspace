import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { testFeatureFindings } from './agent-test-features.mjs';

const agent = (features) => `citadel-workspace-internal-service v0.15.39 (/r/a) [vpn]\ncitadel-internal-service v0.1.0 (/r/b) [${features}]\nserde v1.0.0 [default,derive]\n`;

test('an agent without a test feature passes, one with any is named', () => {
  assert.deepEqual(testFeatureFindings(agent('default,vpn,websockets')), []);
  assert.deepEqual(testFeatureFindings(agent('default,test-seams,vpn')), ['citadel-internal-service has test-seams']);
  assert.deepEqual(testFeatureFindings(`${agent('vpn')}citadel_proto v0.12.0 (/r/c) [localhost-testing,std]\n`), ['citadel_proto has localhost-testing']);
});

test('a list the agent is not on is no pass', () => {
  assert.equal(testFeatureFindings('').length, 1);
  assert.equal(testFeatureFindings('serde v1.0.0 [default]\n').length, 1);
});

test('both scripts that build the shipped agent ask before they build', () => {
  for (const [file, build] of [['build-agent-unix.sh', 'cargo build --release'], ['build-agent-windows.ps1', 'cargo build --release']]) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const asks = text.indexOf('node scripts/check-agent-has-no-test-features.mjs');
    assert.ok(asks > 0 && asks < text.indexOf(build), file);
  }
});
