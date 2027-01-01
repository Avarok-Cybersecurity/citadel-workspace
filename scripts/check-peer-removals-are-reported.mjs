/**
 * A contact's connection is never taken out of a session without the supervisor being told.
 *
 * The supervisor redials a contact it believes lost. A call's re-dial
 * (`requests/media/redial.rs`) and a dial that cleared a stale entry
 * (`requests/peer/listed_link.rs`) removed the contact from `conn.peers` and said nothing; when the
 * dial that followed failed, the supervisor still counted the contact as connected and nobody
 * dialled again, while the window showed them online.
 *
 * So every function that takes an entry out must also, in its own body, either report it --
 * `peer_gone` (lost: redial it), `redial_begins` (I am dialling it), `Signal::PeerReleased`
 * (a person ended it: do not), `task::spawn` (the whole link went) -- or be listed below as
 * leaving that to its caller, whose body is then held to the same rule.
 *
 * Exact in both directions: a listed function that removes nothing any more fails too. And a
 * file that says `redial_begins` must say `Signal::Dialled`, or be listed with the one that does:
 * the supervisor waits for that dial.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KERNEL = join(ROOT, 'citadel-internal-service', 'citadel-internal-service', 'src', 'kernel');

/** What takes an entry out of a session's contacts; `peers` is `Connection::peers`. */
const TAKES = [
  /\bpeers\s*\.\s*(?:remove|drain|clear|retain|extract_if)\s*\(/,
  /\btake_reported_peer\s*\(/,
  /\bcleanup_reported_peer\s*\(/,
  // With `None` it removes the session, which check-session-removals-are-documented.mjs holds.
  /\bcleanup_state\s*\((?![^;{]*,\s*None\s*\))/,
  /\btake_ended\s*\(/,
  /\blost_peers::take\s*\(/,
  /\bcarried::set_aside\s*\(/,
  /\btask::begin\s*\(/,
  /\bcarried_release::release\s*\(/,
];

const REPORTS = /\bpeer_gone\s*\(|\bredial_begins\s*\(|\breport_end\s*\(|\bSignal::PeerReleased\b|\btask::spawn\s*\(/;

/** `file:function`s that say nothing themselves, and why that is enough: mostly the caller does. */
const HANDS_ON = new Map([
  ['reconnect/instance.rs:take_reported_peer', 'decides whether the end is about this connection; its callers hold the session'],
  ['requests/peer/disconnect.rs:cleanup_reported_peer', 'returns the entry, kept alive until the SDK is told'],
  ['requests/peer/disconnect.rs:cleanup_state', 'returns the entry, as cleanup_reported_peer'],
  ['reconnect/carried.rs:take_ended', 'returns the carried entry whose link ended'],
  ['reconnect/carried_release.rs:release', 'the release of a carried contact; requests/peer/disconnect.rs says it was on purpose'],
  ['reconnect/carried_release.rs:link_ended', 'the end of a link a person already released: `release` said so'],
  ['reconnect/carried_rules.rs:set_aside', 'moves entries to `carried`, for reconnect/task.rs'],
  ['reconnect/lost_peers.rs:take', 'empties the contacts of a dropped session, for reconnect/task.rs'],
  ['reconnect/task.rs:begin', 'the session dropped; every caller runs task::spawn, which tells the supervisor the whole link went'],
]);

/** Files whose `redial_begins` another file answers with `Signal::Dialled`. */
const ANSWERED_IN = new Map([['requests/peer/listed_link.rs', 'requests/peer/dial.rs']]);

function* rustFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* rustFiles(full);
    else if (entry.endsWith('.rs') && !/(^|_)tests?(_|\.rs$)/.test(entry)) yield full;
  }
}

/** Comments and string literals blanked, positions kept, and the `#[cfg(test)]` module cut. */
function code(file) {
  const text = readFileSync(file, 'utf8');
  const testAt = text.search(/^#\[cfg\(test\)\]\s*\n(?:#\[path[^\n]*\n)?mod /m);
  const live = testAt === -1 ? text : text.slice(0, testAt);
  const blank = (c) => c.replace(/[^\n]/g, ' ');
  return live.replace(/\/\/[^\n]*|"(?:[^"\\]|\\[\s\S])*"/g, blank);
}

/** `{ name, line, body }` of every function in `text`. */
function functionsIn(text) {
  const found = [];
  for (const m of text.matchAll(/\bfn\s+([A-Za-z_]\w*)/g)) {
    let i = m.index;
    while (i < text.length && text[i] !== '{' && text[i] !== ';') i += 1;
    if (text[i] !== '{') continue;
    const from = i;
    for (let depth = 0; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}' && (depth -= 1) === 0) break;
    }
    found.push({ name: m[1], line: text.slice(0, m.index).split('\n').length, body: text.slice(from, i + 1) });
  }
  return found;
}

if (!existsSync(KERNEL)) {
  console.error(`FAIL: ${relative(ROOT, KERNEL)} is not present, so this gate examined nothing.`);
  process.exit(1);
}

const failures = [];
const handsOnSeen = new Set();
let removers = 0;
for (const file of rustFiles(KERNEL)) {
  const rel = relative(KERNEL, file);
  // The supervisor's own `peers` is what it believes, not the session's contacts.
  if (rel.startsWith('supervisor/')) continue;
  const text = code(file);
  for (const fn of functionsIn(text)) {
    if (!TAKES.some((takes) => takes.test(fn.body))) continue;
    removers += 1;
    const id = `${rel}:${fn.name}`;
    if (HANDS_ON.has(id)) handsOnSeen.add(id);
    else if (!REPORTS.test(fn.body)) {
      failures.push(`kernel/${rel}:${fn.line}: \`${fn.name}\` takes a contact's connection out of its session and does not tell the supervisor`);
    }
  }
  if (/\bredial_begins\s*\(/.test(text) && !/\bfn\s+redial_begins\b/.test(text)) {
    const answering = ANSWERED_IN.get(rel);
    const answers = answering === undefined ? text : code(join(KERNEL, answering));
    if (!/\bSignal::Dialled\s*\(/.test(answers)) {
      failures.push(`kernel/${rel}: says a dial begins (redial_begins) and never says how it went (Signal::Dialled): the supervisor waits for it for good`);
    }
  }
}
for (const id of HANDS_ON.keys()) {
  if (!handsOnSeen.has(id)) failures.push(`${id} is listed as taking a contact out and takes none out: a stale entry, or this scan stopped seeing it`);
}

if (failures.length > 0) {
  for (const f of failures) console.error(`::error::${f}`);
  console.error('\nFAIL: report it with peer_gone, redial_begins or Signal::PeerReleased (responses/peer_ended.rs), or, if the entry goes to the caller, list the function here with its reason.');
  process.exit(1);
}
console.log(`check-peer-removals-are-reported: ${removers} function(s) take a contact's connection out, and the supervisor hears of each.`);
