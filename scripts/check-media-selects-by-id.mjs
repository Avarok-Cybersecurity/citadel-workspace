/**
 * The agent's media code chooses a channel, a session or a window by its identity, in one
 * place each.
 *
 * Two calls were lost to code that took whichever it found. A peer dialled again left two
 * offers of a UDP channel in one plain list, and the open took the first to deliver: each agent
 * sat on a different channel, both sending, neither receiving. And a media session, which has
 * one owning window, was handed to whichever window of the session asked last, with nothing said
 * to the one it was taken from.
 *
 * Both are now decided by identity, each in one file (docs/plans/connection-identity-2-invariants.md):
 *
 *   A1  offers are raced only in kernel/media/tagged_offer.rs, where each carries the peer
 *       connection that made it and an open asks for the offers OF a connection;
 *   A2  a `MediaSessionOpened` is built only by `opened()`, which takes the session's binding;
 *   A3  a session's owner is compared only in requests/media/ownership.rs (the decision) and
 *       requests/media/moved.rs (whether the holder read before the lock is still the holder);
 *   A4  a live call's channel changes only in `MediaSession::rebind_transport`, called only from
 *       `Connection::offer_restored_udp`.
 *
 * This gate holds the rest of the kernel to that: the same thing done anywhere else fails here.
 * It also fails when a permitted site no longer does the thing it is permitted to (the rule
 * moved, or the scan broke), so a rename cannot leave it examining nothing.
 *
 * SELF-TESTED ON EVERY RUN. Each rule is first applied to the real sources with its violation
 * planted in memory, and must report it; a rule that cannot see its own violation fails the
 * gate before the tree is looked at.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KERNEL = join(ROOT, 'citadel-internal-service', 'citadel-internal-service', 'src', 'kernel');

/**
 * Each rule: what must not appear (`pattern`, matched against code with comments removed),
 * the files that may contain it, and a line that plants a violation for the self-test.
 */
const RULES = [
  {
    id: 'A1 offers are raced in one place',
    pattern: /\bselect_all\s*\(/,
    scope: ['media/', 'requests/media/'],
    allowed: ['media/tagged_offer.rs'],
    plant: 'let (first, _, _) = futures::future::select_all(offers.iter_mut()).await;',
    why: 'race offers through `Offers::first_usable_of`, which races only those of one connection',
  },
  {
    id: 'A1 an offer cannot be stored without its connection',
    pattern: /Vec\s*<\s*(?:OneshotReceiver|oneshot::Receiver|Receiver)\s*<\s*UdpChannel\b/,
    scope: [''],
    allowed: [],
    plant: 'struct Held<R: Ratchet> { offers: Vec<OneshotReceiver<UdpChannel<R>>> }',
    why: 'hold offers in `Offers<UdpChannel<R>>`, where each is tagged with its connection',
  },
  {
    id: 'A2 an opened session says what it is bound to',
    pattern: /\bMediaSessionOpened\s*\{/,
    scope: [''],
    allowed: ['requests/media/mod.rs'],
    plant: 'let answer = MediaSessionOpened { cid, peer_cid, unreliable: true, max_frame_bytes, binding: None, request_id };',
    why: 'answer through `requests::media::opened()`, which requires the binding',
  },
  {
    id: 'A3 a session owner is compared in one place',
    pattern: /(?:\bowner\b(?:\s*\(\s*\))?\s*\)?\s*(?:==|!=))|(?:(?:==|!=)\s*(?:Some\s*\(\s*)?(?:[\w]+\.)*owner\b)/,
    scope: ['media/', 'requests/media/'],
    allowed: ['requests/media/ownership.rs', 'requests/media/moved.rs'],
    plant: 'if session.owner() == uuid { confirm(); }',
    why: 'ask `ownership::on_open`, `send_authorised` or `close_authorised`',
  },
  {
    id: "A4 a live call's channel changes in one place",
    pattern: /\.\s*rebind_transport\s*\(/,
    scope: [''],
    allowed: ['mod.rs'],
    plant: 'call.rebind_transport(tx, rx, cid, peer_cid);',
    why: 'hand a restored channel to `Connection::offer_restored_udp`, which checks whose it is',
  },
];

/** Rust source with comments and string contents removed, so prose cannot match a rule. */
function codeOnly(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, '')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

function isTestFile(path) {
  return /(^|[\\/])tests\.rs$/.test(path) || /_tests?\.rs$/.test(path) || /[\\/]tests[\\/]/.test(path);
}

function* rustFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* rustFiles(full);
    else if (entry.endsWith('.rs')) yield full;
  }
}

/** `{ file (kernel-relative, forward slashes) -> code }` for every non-test kernel source. */
function readKernel() {
  const sources = new Map();
  for (const full of rustFiles(KERNEL)) {
    const file = relative(KERNEL, full).split(sep).join('/');
    if (!isTestFile(file)) sources.set(file, codeOnly(readFileSync(full, 'utf8')));
  }
  return sources;
}

/** The findings of `rule` over `sources`: each a file and the first offending line. */
function violations(rule, sources) {
  const found = [];
  for (const [file, code] of sources) {
    if (!rule.scope.some((prefix) => file.startsWith(prefix))) continue;
    if (rule.allowed.includes(file)) continue;
    const line = code.split('\n').findIndex((text) => rule.pattern.test(text));
    if (line !== -1) found.push({ file, line: line + 1 });
  }
  return found;
}

if (!existsSync(KERNEL)) {
  console.error(`FAIL: ${relative(ROOT, KERNEL)} is not present, so this gate examined nothing.`);
  process.exit(1);
}

const sources = readKernel();
const failures = [];

for (const rule of RULES) {
  // The control: the violation, planted in a file the rule covers and does not permit, is seen.
  const host = `${rule.scope.find((prefix) => prefix !== '') ?? 'requests/media/'}planted_by_the_gate.rs`;
  const planted = new Map(sources).set(host, codeOnly(`fn planted() {\n    ${rule.plant}\n}\n`));
  if (!violations(rule, planted).some((v) => v.file === host)) {
    failures.push(`${rule.id}: the rule does not see its own planted violation; the gate is broken`);
    continue;
  }
  // The same line in a comment is prose, not a violation.
  const prose = new Map(sources).set(host, codeOnly(`// ${rule.plant}\n`));
  if (violations(rule, prose).some((v) => v.file === host)) {
    failures.push(`${rule.id}: the rule matches a comment; the gate is broken`);
    continue;
  }
  for (const permitted of rule.allowed) {
    const code = sources.get(permitted);
    if (code === undefined) failures.push(`${rule.id}: permitted file kernel/${permitted} does not exist`);
    else if (!rule.pattern.test(code)) {
      failures.push(`${rule.id}: kernel/${permitted} is permitted to, and no longer does; update the rule`);
    }
  }
  for (const { file, line } of violations(rule, sources)) {
    failures.push(`${rule.id}: kernel/${file}:${line}\n      ${rule.why}`);
  }
}

if (failures.length > 0) {
  console.error('FAIL: media code chooses by something other than identity, or outside its one place.\n');
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error('\nThe rules and their reasons: docs/plans/connection-identity-2-invariants.md');
  process.exit(1);
}
console.log(`ok: ${RULES.length} rules over ${sources.size} kernel sources, each seen to catch its own violation.`);
