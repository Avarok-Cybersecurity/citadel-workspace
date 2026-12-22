/**
 * The page's call code acts on what is its own call's, and asks before it does.
 *
 * A tab's call shares its account with other tabs, its session with other windows, and its
 * socket with every session in the browser. Three places took what arrived without asking
 * whose it was:
 *
 *   P1  the call manager was handed a signal and its sender, never who it was addressed to;
 *   P3  a peer's frames were admitted on ANY `MediaSessionOpened` for the tab's account, not
 *       the answer to the open this tab sent;
 *   P5  the leader tab put any follower's frame on its socket, as whichever session it named.
 *
 * Each now asks (citadel-workspaces/src/lib/call/identity/). TypeScript holds the calls that
 * take a required argument; this gate holds the rest, which a type cannot:
 *
 *   - a `call:signal` event is emitted with the recipient it was delivered for;
 *   - `MediaSessionOpened` is read off the socket only by the transport (matching its own
 *     request id) and the inbound gate, and the inbound gate asks `isOwnOpen` first;
 *   - a relayed frame is delivered only after `senderHolds` is asked.
 *
 * It fails when a permitted file no longer does what it is permitted to, so a rename cannot
 * leave it examining nothing. SELF-TESTED ON EVERY RUN: each rule's violation is planted in
 * memory and must be reported, and the same text in a comment must not be.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'citadel-workspaces', 'src');

const RULES = [
  {
    id: 'P1 a call signal is handed on with its recipient',
    // An emit of 'call:signal' whose payload does not name the recipient.
    pattern: /emit\(\s*'call:signal'\s*,(?![^;]*\brecipientCid\b)/,
    allowed: [],
    requiredIn: { file: 'lib/p2p/message-handler.ts', pattern: /emit\(\s*'call:signal'\s*,[^;]*\brecipientCid\b/ },
    plant: "eventEmitter.emit('call:signal', { peerCid, payload: signal });",
    why: 'emit `recipientCid` with it: the call manager refuses a signal for another account',
  },
  {
    id: "P3 a media session's answer is read only by who can tell it is this tab's",
    pattern: /\.MediaSessionOpened\b/,
    allowed: ['lib/call/websocket-call-transport.ts', 'components/call/use-inbound-media.ts'],
    requiredIn: { file: 'components/call/use-inbound-media.ts', pattern: /isOwnOpen\(\s*opened\.request_id\s*\)/ },
    plant: 'const opened = message.MediaSessionOpened as { peer_cid: bigint } | undefined;',
    why: 'take admission from the transport (its own request id) or ask `callIdentity.isOwnOpen`',
  },
  {
    id: 'P5 a relayed frame is delivered only after asking whether its sender holds the session',
    // A sink send in the relay with no holder check before it in the same function body.
    pattern: /sink\.sendMediaFrame\(/,
    allowed: ['lib/multi-instance/media-frame-relay.ts'],
    scope: ['lib/multi-instance/'],
    requiredIn: { file: 'lib/multi-instance/media-frame-relay.ts', pattern: /senderHolds\(\s*frame\.cid\s*\)[\s\S]*sink\.sendMediaFrame\(/ },
    plant: 'sink.sendMediaFrame(frame.cid, frame.peerCid, frame.track, frame.kind, frame.timestamp, frame.flags, frame.payload, frame.repeat);',
    why: 'relay through `deliverRelayedFrame`, which asks `senderHolds` first',
  },
];

/** TypeScript with comments and string contents removed, except the event name rules look for. */
function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?!call:signal')(?:[^'\\\n]|\\.)*'/g, "''");
}

function isTest(file) {
  return file.includes('__tests__/') || /\.test\.tsx?$/.test(file);
}

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* sourceFiles(full);
    else if (/\.tsx?$/.test(entry)) yield full;
  }
}

function readSources() {
  const sources = new Map();
  for (const full of sourceFiles(SRC)) {
    const file = relative(SRC, full).split(sep).join('/');
    if (!isTest(file)) sources.set(file, codeOnly(readFileSync(full, 'utf8')));
  }
  return sources;
}

function violations(rule, sources) {
  const found = [];
  for (const [file, code] of sources) {
    if (rule.scope && !rule.scope.some((prefix) => file.startsWith(prefix))) continue;
    if (rule.allowed.includes(file)) continue;
    const match = rule.pattern.exec(code);
    if (match) found.push({ file, line: code.slice(0, match.index).split('\n').length });
  }
  return found;
}

if (!existsSync(SRC)) {
  console.error(`FAIL: ${relative(ROOT, SRC)} is not present, so this gate examined nothing.`);
  process.exit(1);
}

const sources = readSources();
const failures = [];

for (const rule of RULES) {
  const host = `${rule.scope?.[0] ?? 'lib/call/'}planted-by-the-gate.ts`;
  const planted = new Map(sources).set(host, codeOnly(`export function planted(): void {\n  ${rule.plant}\n}\n`));
  if (!violations(rule, planted).some((v) => v.file === host)) {
    failures.push(`${rule.id}: the rule does not see its own planted violation; the gate is broken`);
    continue;
  }
  const prose = new Map(sources).set(host, codeOnly(`// ${rule.plant}\n`));
  if (violations(rule, prose).some((v) => v.file === host)) {
    failures.push(`${rule.id}: the rule matches a comment; the gate is broken`);
    continue;
  }
  const required = sources.get(rule.requiredIn.file);
  if (required === undefined) failures.push(`${rule.id}: src/${rule.requiredIn.file} does not exist`);
  else if (!rule.requiredIn.pattern.test(required)) {
    failures.push(`${rule.id}: src/${rule.requiredIn.file} no longer asks\n      ${rule.why}`);
  }
  for (const { file, line } of violations(rule, sources)) {
    failures.push(`${rule.id}: src/${file}:${line}\n      ${rule.why}`);
  }
}

if (failures.length > 0) {
  console.error("FAIL: call code acts on something without asking whether it is this tab's call's.\n");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`ok: ${RULES.length} rules over ${sources.size} sources, each seen to catch its own violation.`);
