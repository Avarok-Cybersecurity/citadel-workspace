#!/usr/bin/env node
/**
 * Every hosted CSP admits exactly the UDP ports the agent may serve WebTransport on.
 *
 * When the system refuses the agent's own UDP port (a Windows excluded port range, or a port
 * another program holds), the agent falls back to a fixed list of others and the menu-bar link
 * names the one it bound. A hosted page can dial only what its connect-src names, so a port the
 * agent may take but the CSP does not admit is an agent no hosted page can reach, with a console
 * error as the only symptom; a port the CSP admits but the agent never takes is a hole for nothing.
 *
 * The list has one source, citadel-workspace-internal-service/wt-fallback-ports.json:
 *   - the agent compiles it in (wt_port.rs `include!`);
 *   - the page imports it (citadel-workspaces/src/lib/loopback-wt/wt-ports.ts), and no other
 *     page source names one of its ports;
 *   - the Worker derives its CSP from it (deploy/tenant-worker/control/ui.mjs), and is CALLED here:
 *     the agent origin then exactly the fallbacks, each once, and none without an agent origin;
 *   - nginx cannot import it, so its policy names the origins literally, right after
 *     `${LOOPBACK_AGENT_ORIGIN}`, and that literal is compared with the list here.
 * No `127.0.0.1:*` wildcard anywhere: the policy names ports, not a range.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIST = 'citadel-workspace-internal-service/wt-fallback-ports.json';
const AGENT = 'citadel-workspace-internal-service/src/wt_port.rs';
const PAGE = 'citadel-workspaces/src/lib/loopback-wt/wt-ports.ts';
const NGINX = 'docker/ui/nginx.conf.template';
const WORKER = 'deploy/tenant-worker/control/ui.mjs';
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

const problems = [];
const ports = JSON.parse(read(LIST));
if (!Array.isArray(ports) || ports.length === 0 || !ports.every((p) => Number.isInteger(p) && p >= 1024 && p < 49152)) {
  console.error(`${LIST}: not a list of ports in 1024..49151 (below the dynamic range Windows reserves from): ${JSON.stringify(ports)}`);
  process.exit(1);
}
if (new Set(ports).size !== ports.length) problems.push(`${LIST}: a port is listed twice: ${ports.join(', ')}`);
const origins = ports.map((p) => `https://127.0.0.1:${p}`);
const loopbackSources = (directive) => directive.split(/\s+/).filter((s) => /127\.0\.0\.1|localhost|^\$\{LOOPBACK_AGENT_ORIGIN\}$/.test(s));
const connectSrc = (policy) => policy.split(';').map((d) => d.trim()).find((d) => d.startsWith('connect-src ')) ?? '';
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// The agent and the page read the list itself.
if (!read(AGENT).includes('include!("../wt-fallback-ports.json")')) problems.push(`${AGENT}: does not include! the list; the agent would fall back to ports the CSP does not name.`);
if (!read(PAGE).includes("from '../../../../citadel-workspace-internal-service/wt-fallback-ports.json'")) problems.push(`${PAGE}: does not import the list.`);
const pageSources = execFileSync('git', ['ls-files', 'citadel-workspaces/src'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => /\.(ts|tsx)$/.test(f) && !/__tests__\/|\.test\./.test(f));
for (const file of pageSources) {
  const text = read(file);
  const named = ports.filter((p) => new RegExp(`\\b${p}\\b`).test(text));
  if (named.length > 0) problems.push(`${file}: names fallback port(s) ${named.join(', ')}; read them from wt-ports.ts.`);
}

// nginx: each policy names the agent origin and then exactly the list, and no other loopback source.
const policies = [...read(NGINX).matchAll(/^\s*default\s+"([^"]+)";/gm)].map((m) => m[1]);
if (policies.length === 0) problems.push(`${NGINX}: no policy found; nothing was compared.`);
for (const policy of policies) {
  const loopback = loopbackSources(connectSrc(policy));
  const expected = ['${LOOPBACK_AGENT_ORIGIN}', ...origins];
  if (!same(loopback, expected)) problems.push(`${NGINX}: connect-src's loopback sources are\n      ${loopback.join(' ')}\n    not\n      ${expected.join(' ')}`);
}

// The Worker, called: with an agent origin on a port not in the list (any --bind port; not the
// released one, which no gate may name: check-tests-never-use-the-agent-port), with one on a
// fallback port, and with none.
const { contentSecurityPolicy } = await import(pathToFileURL(join(ROOT, WORKER)).href);
const configured = 'https://127.0.0.1:4433';
const cases = [
  [configured, [configured, ...origins]],
  [origins[0], origins],
  ['', []],
];
for (const [agent, expected] of cases) {
  const loopback = loopbackSources(connectSrc(contentSecurityPolicy(agent, '', '')));
  if (!same(loopback, expected)) problems.push(`${WORKER}: with agent origin '${agent}', connect-src's loopback sources are [${loopback.join(' ')}], not [${expected.join(' ')}]`);
}

for (const [where, text] of [[NGINX, read(NGINX)], [WORKER, contentSecurityPolicy(configured, '', '')]]) {
  if (/127\.0\.0\.1:\*|localhost:\*/.test(text)) problems.push(`${where}: a loopback port wildcard; name the ports.`);
}

if (problems.length > 0) {
  console.error('The hosted CSPs and the agent disagree on its WebTransport ports:\n');
  for (const p of problems) console.error(`  - ${p}`);
  console.error(`\nThe list is ${LIST}; the agent, the page and the Worker read it, and nginx's policy names it literally.`);
  process.exit(1);
}
console.log(
  `The agent's ${ports.length} WebTransport fallback ports (${ports.join(', ')}) are what nginx's ${policies.length} `
  + `policy and the Worker's ${cases.length} cases admit, read by the agent and the page; `
  + `${pageSources.length} page sources name none of them.`,
);
