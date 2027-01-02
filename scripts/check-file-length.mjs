#!/usr/bin/env node
/**
 * The 250-line cap on UI source files.
 *
 * This lived only as inline bash inside validate.yml, so there was no way to run
 * it locally without hand-copying the loop and the skip list. That is not a
 * hypothetical cost: the cap was pushed over and committed three separate times,
 * twice AFTER the failure was recorded, because the local loop ran tsc, eslint
 * and vitest and had no way to run this.
 *
 * A CI gate with no runnable local form is a gate that will be broken by
 * whoever cannot run it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'citadel-workspaces', 'src');
const LIMIT = 250;

/**
 * Files that pre-date the cap and already exceeded it, WITH the length each was
 * at when it was exempted. A file here may shrink; it may not grow.
 *
 * The exemption used to be a bare name, which is an allowance without a bound:
 * `components/ui/sidebar.tsx` is at 764 lines, three times the cap, and nothing
 * would have objected at 1500. That is the opposite of what the cap is for --
 * the exempt files are the ones most likely to keep accreting, because they are
 * the ones nobody is asked to split.
 *
 * Ratcheting also self-cleans: drop a file under the limit and the entry stops
 * being needed, and the check below says so rather than letting a dead
 * exemption sit there shielding a future violation.
 *
 * THE RATCHET TURNS BOTH WAYS, which it did not. A file shrinking below its
 * entry left the entry where it was, so the difference became slack that a
 * later change could spend in silence. Four of the seven entries had grown
 * slack that way, the largest 152 lines: `types/messaging-layer.ts` was
 * recorded at 605 and is 453, so a hundred and fifty lines could be added to
 * the file least likely to be split, with the gate green and its own header
 * saying these "carry their exact length and cannot grow".
 *
 * So an entry above the file's real length is now a FAILURE, with the number to
 * write. That is noisier -- every legitimate shrink asks for a one-line edit --
 * and it is the only version of this gate whose promise is true.
 */
const SKIP = new Map([
  // One to three lines over, each of them an `import type` the typing programme
  // added. The cap is about how much LOGIC one file holds, and an import line
  // adds none -- but an exemption is still an exemption, so these carry their
  // exact length and cannot grow. They are the natural next candidates to split,
  // and dropping any of them under 250 removes its entry automatically.
  // A guard that refuses to sign out of a session with no CID, after the
  // decision itself was moved to orphan-session-disconnect.ts. The remaining
  // growth is the branch and its explanation.
  // 252, up one from 251: `openingSessions`, the map that stops two callers
  // opening the same peer's media session at once. `accept()` opens for every
  // peer that has answered and the CallAccept handler opens for the one that
  // just did, so in a group call they raced and the service refused the second
  // with "a media open or teardown is already in progress with this peer".
  // One field, and the explanation lives with the code that uses it.
  // Seventeen forwardRef components each gained a two-line return type, which
  // is what the explicit-type policy asks for. Still nearly twice the cap and
  // still the first file that should be split.
  // --- Files that grew explaining a defect they now prevent ---------------
  //
  // Each of these gained the comment that says why its guard exists: a read
  // that failed being told from a key that is absent, a write refused because
  // the collection it would replace was never read, a log argument that cost a
  // second of main-thread time for a logger production compiles away. The
  // explanation is the durable part -- the code without it invites the same
  // change back -- so these carry their exact length and cannot grow.
  //
  // `peer-registration-store/persistence.ts` is absent because its split
  // (local-db-client.ts) brought it under the cap outright, which is the
  // outcome to prefer where a cohesive unit exists to cut.
  //
  // The natural next cuts, in order: Landing.tsx (three dialogs that could be
  // lazy) and revfs-service.ts (it holds a store AND its persistence).
  ['lib/revfs/revfs-retry.ts', 254],

  ['components/ui/sidebar.tsx', 484],
  ['lib/file-transfer/service.ts', 271],
  // Two data-testid attributes, so the integration suite's readiness probe can
  // stop keying on button copy — see ROBUSTNESS round 168.
  ['types/messaging-layer.ts', 404],
  // Not written here: a byte-for-byte copy of citadel-app-sdk-types' generated ABI
  // constants (every op's arguments and reply), held to its source by the UI's
  // generated-drift test. Splitting it would break that equality; it changes only
  // when the SDK does, and then this entry moves with it. 381: the app lifecycle's transition
  // table, close reasons and the closing groups, generated from lifecycle.rs (docs/app-lifecycle.md).
  // 421: the topic ops and constants and the plane tables (TRANSPORT_CAPABILITY,
  // SERVE_PLANE_CAPABILITY), generated from the Rust constants (docs/plans/p2p-demo-design.md).
  // 423: TOPIC_ENVELOPE_TAG and TOPIC_ENVELOPE_OVERHEAD, which the agent caps a topic's group by.
  // 430: storage.node.authored, its KV_BACKEND_CAPABILITY row and the KvListAuthored op
  // (Calendar design §3.3.1).
  // 434: HTTP_METHODS, rendered from HttpMethod::ALL so the host stops restating the methods.
  // 501: random bytes, the time and `ui.conversation` (docs/contracts/rel-1228/ui-conversation-abi.md).
  // 502: ABI_MINOR_LOOK, the minor that dresses a conversation (same contract, section 6).
  // 536: `ui.text` and saving back an opened file: their ops, events and limits (docs/contracts/ui-text-abi.md).
  // 506: the limits are a file of their own now (AbiLimits.ts), and `window.people` is in (docs/contracts/window-people-abi.md).
  // 522: menus, `app_stop`, a new file's first save and what a suspended app keeps (docs/app-lifecycle.md).
  // 544: an app's own pixels, redirects handed back and `net.host.public`, and the limits of a report
  // of work (citadel-app-sdk-types/src/calls/work.rs).
  ['lib/citadel-apps/sdk/generated/AbiConstants.ts', 544],
]);

/**
 * The agent's own crate, held to the same cap with no exemption, tests excluded as above
 * (`tests.rs`, `*_tests.rs`). Its main.rs was the one Rust file nothing measured: at 673 lines it
 * grew again in the release before it was split into run.rs and startup_config.rs; this keeps the
 * split from growing back.
 */
const RUST_ROOTS = ['citadel-workspace-internal-service/src'];

if (!statSync(SRC, { throwIfNoEntry: false })) {
  console.error('check-file-length: citadel-workspaces/src is missing, so nothing was checked.');
  process.exit(1);
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      // Tests are excluded on purpose. The cap exists to stop a MODULE
      // accreting responsibilities; a test file's length measures how many
      // cases are covered, which is the opposite signal.
      if (entry !== '__tests__' && entry !== 'node_modules') yield* walk(full);
    } else if (/\.tsx?$/.test(entry) && !entry.endsWith('.bak')) {
      yield full;
    }
  }
}

function* rustSources(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* rustSources(full);
    else if (/\.rs$/.test(entry) && entry !== 'tests.rs' && !entry.endsWith('_tests.rs')) yield full;
  }
}

const rustViolations = [];
let rustChecked = 0;
for (const root of RUST_ROOTS) {
  if (!statSync(join(ROOT, root), { throwIfNoEntry: false })) {
    console.error(`check-file-length: ${root} is missing, so its Rust was not checked.`);
    process.exit(1);
  }
  for (const file of rustSources(join(ROOT, root))) {
    rustChecked += 1;
    const lines = readFileSync(file, 'utf8').split('\n').length - 1;
    if (lines > LIMIT) rustViolations.push({ rel: relative(ROOT, file), lines });
  }
}
if (rustViolations.length > 0) {
  for (const { rel, lines } of rustViolations) console.error(`::error file=${rel}::${rel} has ${lines} lines (limit: ${LIMIT})`);
  console.error(`\nFAIL: ${rustViolations.length} Rust file(s) of the agent's crate exceed the ${LIMIT}-line limit; move a cohesive unit into its own module.`);
  process.exit(1);
}

const violations = [];
const grown = [];
const shrunk = [];
const lowered = [];
const seen = new Set();
let checked = 0;
for (const file of walk(SRC)) {
  const rel = relative(SRC, file);
  const lines = readFileSync(file, 'utf8').split('\n').length - 1;

  const allowance = SKIP.get(rel);
  if (allowance !== undefined) {
    seen.add(rel);
    if (lines > allowance) grown.push({ rel, lines, allowance });
    else if (lines <= LIMIT) shrunk.push({ rel, lines });
    // Still over the cap, but under its recorded length: the entry has become
    // slack. Lower it, or the next change spends the difference for free.
    else if (lines < allowance) lowered.push({ rel, lines, allowance });
    continue;
  }

  checked += 1;
  if (lines > LIMIT) violations.push({ rel, lines });
}

// An exemption for a file that no longer exists is an exemption waiting to
// shield a new file that takes the same path.
const missing = [...SKIP.keys()].filter((rel) => !seen.has(rel));

if (grown.length > 0) {
  for (const { rel, lines, allowance } of grown) {
    console.error(
      `::error file=citadel-workspaces/src/${rel}::${rel} is exempt at ${allowance} lines and has grown to ${lines}`,
    );
  }
  console.error(`\nFAIL: ${grown.length} exempt file(s) grew.`);
  console.error('An exemption is a ceiling, not a licence. Extract something, or');
  console.error("raise the entry in check-file-length.mjs and say why in the PR.");
  process.exit(1);
}

if (shrunk.length > 0) {
  for (const { rel, lines } of shrunk) {
    console.error(`${rel} is down to ${lines} lines and no longer needs its exemption.`);
  }
  console.error(`\nFAIL: remove ${shrunk.length} stale entr(y/ies) from SKIP.`);
  process.exit(1);
}

if (lowered.length > 0) {
  for (const { rel, lines, allowance } of lowered) {
    console.error(
      `::error file=citadel-workspaces/src/${rel}::${rel} is recorded at ${allowance} lines ` +
        `but is ${lines}; lower the entry to ${lines}`,
    );
  }
  console.error(
    `\nFAIL: ${lowered.length} exemption(s) sit above the file's real length.`,
  );
  console.error('That difference is slack a later change can spend without this gate');
  console.error('noticing. The ratchet only means anything if it turns both ways.');
  process.exit(1);
}

if (missing.length > 0) {
  for (const rel of missing) console.error(`${rel} is exempted but does not exist.`);
  console.error('\nFAIL: drop the dead entr(y/ies) from SKIP.');
  process.exit(1);
}

if (violations.length > 0) {
  for (const { rel, lines } of violations.sort((a, b) => b.lines - a.lines)) {
    console.error(`::error file=citadel-workspaces/src/${rel}::${rel} has ${lines} lines (limit: ${LIMIT})`);
  }
  console.error(`\nFAIL: ${violations.length} file(s) exceed the ${LIMIT}-line limit.`);
  console.error('Extract a cohesive unit rather than compressing prose — and note that');
  console.error('rewriting a comment at the same length does not reduce the count.');
  process.exit(1);
}

console.log(
  `All ${checked} TypeScript files and ${rustChecked} of the agent's Rust files are within the ${LIMIT}-line limit ` +
    `(${SKIP.size} pre-existing files held at their current length).`,
);
