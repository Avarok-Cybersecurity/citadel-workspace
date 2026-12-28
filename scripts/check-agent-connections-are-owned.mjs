#!/usr/bin/env node
/**
 * The local connection belongs to the person running the agent.
 *
 *  1. Every listener in the agent asks whose connection it is (`owners.admit(`), so a way in
 *     added later cannot leave the question out.
 *  2. Every container of ours that runs the agent says `any-user`, because the page's proxy
 *     beside it is another user; without the line every page there is refused.
 *  3. Nothing else does: not the image's own command, which a person may run anywhere, and not
 *     the packages people install.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const tracked = (...globs) =>
  execFileSync('git', ['ls-files', '--', ...globs], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

const IO = 'citadel-internal-service/citadel-internal-service-connector/src/io_interface';
/** Where a listener is opened, and the file that asks about each connection it takes. */
const LISTENERS = new Map([
  [`${IO}/websockets.rs`, `${IO}/websockets.rs`],
  [`${IO}/webtransport/endpoint.rs`, `${IO}/webtransport/mod.rs`],
]);
/** Opened, and not a way into the released agent. */
const NOT_A_WAY_IN = new Map([
  [`${IO}/tcp.rs`, 'for the Rust tests; the released agent does not use it'],
]);
const OPENS = /\b(?:TcpListener::bind|UnixListener::bind|TcpSocket::new_v[46]|quinn::Endpoint::(?:new|server)|Endpoint::server)\b/;
const ASKS = /\bowners\s*\.\s*admit\(/;
/** Without comments and inline test modules, which end at the first `}` in the first column. */
const code = (source) =>
  source.replace(/^\s*\/\/.*$/gm, '').replace(/^#\[cfg\(test\)\]\s*\nmod \w+ \{[\s\S]*?^\}/gm, '');

const problems = [];

// git's own `*` crosses directories; `**/` would leave out the files at the top.
const agentSources = tracked(
  `${IO}/*.rs`,
  'citadel-internal-service/citadel-internal-service/src/*.rs',
  'citadel-workspace-internal-service/src/*.rs',
).filter((f) => !/(?:_tests?|\/tests|test_support|_support)\.rs$|\/tests?\//.test(f));
const opened = new Set(agentSources.filter((f) => OPENS.test(code(read(f)))));
for (const file of opened) {
  if (NOT_A_WAY_IN.has(file)) continue;
  const asks = LISTENERS.get(file);
  if (!asks) {
    problems.push(`${file} opens a listener this check does not know. Ask \`owners.admit(..)\` about each connection it takes, then list it here.`);
  } else if (!ASKS.test(code(read(asks)))) {
    problems.push(`${asks} no longer asks \`owners.admit(..)\` about the connections of ${file}.`);
  }
}
for (const file of [...LISTENERS.keys(), ...NOT_A_WAY_IN.keys()]) {
  if (!opened.has(file)) problems.push(`${file} is listed here and opens no listener.`);
}

/** Every agent container needs ALLOWED_ORIGINS to start, so that names the containers. */
const count = (text, pattern) => (text.match(pattern) ?? []).length;
const uncommented = (text) => text.replace(/^\s*#.*$/gm, '');
let containers = 0;
for (const file of [...tracked('docker-compose*.yml', 'docker-compose*.yaml', '*/docker-compose*.yml'), '.github/workflows/publish-images.yml']) {
  const text = uncommented(read(file));
  const agents = count(text, /^\s*-e? *INTERNAL_SERVICE_ALLOWED_ORIGINS\s*[=:]/gm);
  const said = count(text, /^\s*-e? *INTERNAL_SERVICE_CONNECTION_OWNER=any-user\s*$/gm);
  containers += agents;
  if (agents !== said) {
    problems.push(`${file} runs the agent ${agents} time(s) and sets INTERNAL_SERVICE_CONNECTION_OWNER=any-user ${said} time(s).`);
  }
}
if (containers < 4) problems.push(`only ${containers} agent container(s) found; there were four. The layout moved.`);

const PACKAGES = tracked('docker/internal-service/*', 'scripts/package-*', 'scripts/build-*agent*', 'apps/macos-agent/*', 'packaging/*');
for (const file of PACKAGES) {
  if (/any-user/.test(uncommented(read(file)))) {
    problems.push(`${file} sets any-user. An installed agent takes its own user's connections only.`);
  }
}

if (problems.length > 0) {
  console.error(`check-agent-connections-are-owned:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(
  `check-agent-connections-are-owned: ${LISTENERS.size} listeners ask, ${containers} containers say any-user, ` +
    `${PACKAGES.length} package files do not.`,
);
