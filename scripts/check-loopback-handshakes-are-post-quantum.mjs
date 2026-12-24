#!/usr/bin/env node
/**
 * No script or workflow opens TLS to the agent's loopback with a client that lacks post-quantum key
 * exchange. The agent admits X25519MLKEM768 alone (docs/plans/aws-lc-rs.md); curl, wget,
 * openssl s_client, PowerShell's web cmdlets and Python's ssl offer no ML-KEM on the runners, so a
 * smoke dialling through one fails against a healthy agent. Speak through tools/pq-handshake
 * (scripts/lib/agent-handshake.sh, or PQ_HANDSHAKE from scripts/lib/pq-handshake.sh).
 *
 * Written because agent 0.15.37's package smokes (.deb/AppImage, .dmg app, MSI) still dialled
 * with curl. Only Deploy runs them, so Validate passed and the release was blocked (run 51663135980).
 *
 * Pure rules: scripts/lib/loopback-tls-clients.mjs. Control: put agent-handshake.sh's curl back
 * and this fails naming it.
 *
 * Usage: node scripts/check-loopback-handshakes-are-post-quantum.mjs   (reads git ls-files)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST } from './lib/agent-certificate-files.mjs';
import { classicalLoopbackDials } from './lib/loopback-tls-clients.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCANNED = ['scripts', '.github', 'tools', 'apps', 'deploy', 'docker'].flatMap((dir) =>
  ['sh', 'bash', 'ps1', 'py', 'mjs', 'js', 'yml', 'yaml'].map((ext) => `:(glob)${dir}/**/*.${ext}`),
);
const TESTS = /\.test\.mjs$/;

const paths = execFileSync('git', ['ls-files', '-z', '--', ...SCANNED], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((p) => p !== '' && !TESTS.test(p));
// One at the top of scripts/ and one below it: a pathspec that missed either level judged nothing there.
const MUST_SCAN = ['scripts/smoke-windows-msi.ps1', 'scripts/smoke-linux-packages.sh', 'scripts/lib/agent-handshake.sh'];
const unscanned = MUST_SCAN.filter((p) => !paths.includes(p));
if (unscanned.length > 0) {
  console.error(`FAIL: git ls-files did not list ${unscanned.join(', ')}; this gate would not judge them.`);
  process.exit(1);
}

const files = paths.map((path) => ({ path, text: readFileSync(join(ROOT, path), 'utf8') }));
const found = classicalLoopbackDials(files, HOST);
if (found.length > 0) {
  console.error(`FAIL: ${found.length} command(s) open TLS to ${HOST} with a client that has no post-quantum key exchange;`);
  console.error('the agent refuses them. Speak through scripts/lib/agent-handshake.sh or PQ_HANDSHAKE (scripts/lib/pq-handshake.sh):');
  for (const f of found) console.error(`  ${f.path}:${f.line}: ${f.text.slice(0, 160)}`);
  process.exit(1);
}
console.log(`OK: ${files.length} scripts and workflows reach ${HOST} through the post-quantum client only.`);
