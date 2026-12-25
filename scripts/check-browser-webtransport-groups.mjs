#!/usr/bin/env node
/**
 * X25519 reaches browser-facing WebTransport listeners and nothing else.
 *
 * Every TLS end of ours is post-quantum only (citadel_wire's pq_tls), with two exceptions:
 * `THIRD_PARTY`, the process default for HTTPS to hosts that are not ours, and
 * `BROWSER_WEBTRANSPORT`, which admits X25519 because a browser's WebTransport session offers no
 * post-quantum group (Chromium 147 offers X25519, P-256 and P-384 there, though its TCP TLS and
 * plain HTTP/3 offer X25519MLKEM768). That second exception is safe only while it stays on the
 * listeners a browser's WebTransport reaches. This gate holds:
 *
 * 1. pq_tls's native lists (OUTBOUND, OURS_LISTENER, HYBRID_ONLY, P2P) name no classical group;
 * 2. `browser_webtransport()` is called only where a browser-facing WebTransport listener is
 *    built: the SDK's (native_webtransport.rs) and the agent's loopback (agent_tls.rs's
 *    `loopback_webtransport`, which only browser_transports.rs serves);
 * 3. the relays' edge, a workspace of its own that cannot import pq_tls, admits exactly
 *    `BROWSER_WEBTRANSPORT`, and its upstream client offers no classical group.
 *
 * Read as text, so it runs in a job that installs nothing.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PQ_TLS = 'citadel-protocol/citadel_wire/src/standard/pq_tls.rs';
const EDGE_TLS = 'deploy/wt-edge/src/tls.rs';
const EDGE_UPSTREAM = 'deploy/wt-edge/src/upstream.rs';
const POST_QUANTUM = new Set(['MLKEM768', 'MLKEM1024', 'X25519MLKEM768']);
const NATIVE_LISTS = ['OUTBOUND', 'OURS_LISTENER', 'HYBRID_ONLY', 'P2P'];
/** Where each browser-facing provider may be called, and nowhere else. */
const CALLERS = {
  'browser_webtransport()': [
    'citadel-protocol/citadel_proto/src/proto/misc/native_webtransport.rs',
    'citadel-workspace-internal-service/src/agent_tls.rs',
  ],
  'loopback_webtransport()': [
    'citadel-workspace-internal-service/src/browser_transports.rs',
    'citadel-workspace-internal-service/src/agent_tls_tests.rs',
  ],
};
const SKIP = new Set(['target', 'node_modules', '.git', 'wt']);

const read = (path) => readFileSync(join(ROOT, path), 'utf8');

/** The NamedGroup names of `const <name>` in `source`. */
function groupsOf(source, name, file) {
  const m = new RegExp(`const ${name}: [^=]+= &?\\[([^\\]]*)\\]`).exec(source);
  if (m === null) throw new Error(`${file}: no list named ${name}`);
  return [...m[1].matchAll(/NamedGroup::(\w+)/g)].map((g) => g[1]);
}

function rustFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) rustFiles(path, out);
    else if (name.endsWith('.rs')) out.push(path);
  }
  return out;
}

const failures = [];
const pq = read(PQ_TLS);

for (const name of NATIVE_LISTS) {
  const classical = groupsOf(pq, name, PQ_TLS).filter((g) => !POST_QUANTUM.has(g));
  if (classical.length > 0) failures.push(`${PQ_TLS}: ${name} names classical ${classical.join(', ')}`);
}

const browser = groupsOf(pq, 'BROWSER_WEBTRANSPORT', PQ_TLS);
const edge = groupsOf(read(EDGE_TLS), 'LISTENER_GROUPS', EDGE_TLS);
if (edge.join(',') !== browser.join(',')) {
  failures.push(`${EDGE_TLS}: LISTENER_GROUPS [${edge}] is not pq_tls's BROWSER_WEBTRANSPORT [${browser}]`);
}
const upstream = [...read(EDGE_UPSTREAM).matchAll(/post_quantum\(&\[([^\]]*)\]\)/g)].flatMap((m) =>
  [...m[1].matchAll(/NamedGroup::(\w+)/g)].map((g) => g[1]));
if (upstream.length === 0) failures.push(`${EDGE_UPSTREAM}: no post_quantum(&[...]) call found`);
for (const g of upstream.filter((g) => !POST_QUANTUM.has(g))) failures.push(`${EDGE_UPSTREAM}: the upstream client offers classical ${g}`);

const files = ['citadel-protocol', 'citadel-internal-service', 'citadel-workspace-internal-service', 'deploy']
  .flatMap((dir) => rustFiles(join(ROOT, dir)));
for (const [call, allowed] of Object.entries(CALLERS)) {
  const callers = files
    .filter((path) => readFileSync(path, 'utf8').split('\n').some((line) => line.includes(call) && !/^\s*(\/\/|pub fn)/.test(line)))
    .map((path) => relative(ROOT, path))
    .filter((path) => path !== PQ_TLS && !path.endsWith('pq_tls_tests.rs'))
    .sort();
  if (callers.join('\n') !== [...allowed].sort().join('\n')) {
    failures.push(`${call} is called in [${callers.join(', ')}]; only [${allowed.join(', ')}] may`);
  }
}

if (failures.length > 0) {
  for (const f of failures) console.error(`::error::${f}`);
  process.exit(1);
}
console.log(`browser WebTransport groups: [${browser}] on ${CALLERS['browser_webtransport()'].length} listeners and the edge; native lists post-quantum only`);
