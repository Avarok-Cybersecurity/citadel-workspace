import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { agreementFindings, vpnOf } from './vpn-builds-agree.mjs';

const real = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const AGENT = 'citadel-workspace-internal-service';
const KERNEL = 'citadel-workspace-server-kernel';
const FILES = {
  unix: ['scripts/build-agent-unix.sh', AGENT],
  windows: ['scripts/build-agent-windows.ps1', AGENT],
  hosted: ['deploy/tenant-worker/build.sh', 'server-wasm'],
  image: ['docker/workspace-server/Dockerfile', KERNEL],
};
const read = (key, edit = (t) => t) => {
  const [file, what] = FILES[key];
  const text = edit(real(file));
  return { file, builds: vpnOf({ text, what, file }) };
};
const swap = (from, to) => (text) => {
  assert.ok(text.includes(from), `the control's text is gone: ${from}`);
  return text.replaceAll(from, to);
};
const agentOn = {
  unix: swap('features=vendored,self-update', 'features=vendored,self-update,vpn'),
  windows: swap("'vendored,self-update,native-dialogs'", "'vendored,self-update,native-dialogs,vpn'"),
};
const findings = (edits = {}) =>
  agreementFindings({ agents: ['unix', 'windows'].map((k) => read(k, edits[k])), servers: ['hosted', 'image'].map((k) => read(k, edits[k])) });

test('the real files agree, today and with either platform\'s agent turned on', () => {
  assert.deepEqual(findings(), []);
  for (const agent of ['unix', 'windows']) {
    const edits = { [agent]: agentOn[agent] };
    assert.ok(read(agent, edits[agent]).builds.every(Boolean), `${agent} reads as on`);
    assert.deepEqual(findings(edits), []);
  }
});

test('with the agent on, each server turned off is named, for either agent', () => {
  const off = {
    hosted: ['features=vpn\n', 'features=\n'],
    image: [` --features ${KERNEL}/vpn\n`, '\n'],
  };
  for (const [server, [from, to]] of Object.entries(off)) {
    for (const agent of ['unix', 'windows']) {
      const got = findings({ [agent]: agentOn[agent], [server]: swap(from, to) });
      assert.equal(got.length, 1);
      assert.ok(got[0].startsWith(FILES[server][0]) && got[0].includes(FILES[agent][0]), got[0]);
    }
    assert.deepEqual(findings({ unix: swap('vendored,self-update', 'vendored'), [server]: swap(from, to) }), [], 'a server alone may lack it while no agent has it');
  }
});

test('one of an image\'s two kernels without it is enough to fail', () => {
  const got = findings({ unix: agentOn.unix, image: swap(`,${KERNEL}/vpn`, '') });
  assert.equal(got.length, 1);
});

test('a case arm\'s append counts, a comment does not, and what cannot be read is refused', () => {
  const of = (text) => vpnOf({ text, what: 'x', file: 'f' });
  assert.deepEqual(of('features=a\n  Linux) features="$features,vpn" ;;\ncargo build -p x \\\n  --features "$features"\n'), [true]);
  assert.deepEqual(of('# cargo build -p x --features vpn\ncargo build -p x --features vpnish\ncargo build -p x\n'), [false, false]);
  assert.throws(() => of('cargo build -p x --features "$EXTRA"\n'), /cannot read/);
  assert.throws(() => of('cargo build -p x --features $features\n'), /never set/);
  assert.throws(() => of('cargo build -p y\n'), /no build of x/);
});
