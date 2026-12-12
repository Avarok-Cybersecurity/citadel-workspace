/**
 * No text a person reads says "office", "room" or "node": everything below the workspace is a space.
 *
 * Levels are named by the live schema, whose default calls each of them "Space" and whose
 * administrators may call them anything; source that writes a level's name itself contradicts both.
 * The three words stay in the code as ids, type names, routes and file names, so this reads only
 * what is shown: JSX text and attributes, sentences and label constants in TypeScript, sentences in
 * Rust and Swift (a handler's error is shown on the page), and the pages and Markdown people open.
 * Comments, tests, log lines and identifiers are not text (scripts/lib/shown-text-*.mjs). It also
 * refuses `getEntityTypeString(...)` inside text, which prints the id itself.
 *
 * What it cannot see: a word assembled at run time, or a single bare word passed straight to a
 * function. Two words or more, or a single word under a label-like name, are always seen.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { levelWordFindings } from './lib/level-word-findings.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Everything that reaches a person: the app, both servers, the agent and its panel, first-party apps, seeded pages, the docs site. */
const SHOWN = [
  'citadel-workspaces/src', 'citadel-workspaces/index.html', 'citadel-workspaces/vite.config.ts', 'citadel-workspaces/public',
  'citadel-workspace-server-kernel/src', 'citadel-workspace-types/src', 'citadel-workspace-codec/src', 'citadel-workspace-internal-service/src',
  'citadel-internal-service/citadel-internal-service/src', 'citadel-internal-service/citadel-internal-service-types/src',
  'citadel-internal-service/citadel-internal-service-wasm-agent/src', 'citadel-internal-service/citadel-vfs/src',
  'apps/first-party', 'apps/macos-agent', 'deploy/tenant-worker',
  'docker/workspace-server/documents', 'docker/workspace-server/content', 'docs/plugins/src',
];
const READ = /\.(tsx?|jsx?|mjs|rs|swift|md|html)$/;
/** Markdown elsewhere is for whoever works on the code. */
const PAGES = /^(docker|docs)\//;
const NOT_SHOWN = /(^|\/)(__tests__|tests?|e2e|generated|bindings|fixtures)\/|\.test\.|[_-]tests?(_support)?\.rs$|\/tests?_[^/]*\.rs$|^deploy\/tenant-worker\/proof-client\//;

/** Where one of the words is right, and why. Each must still be needed, or the gate fails. */
const ALLOWED = [
  { file: 'citadel-workspaces/src/components/settings/AutoConnectRow.tsx', text: 'node', why: 'the value of a choice, matched in code and never drawn' },
  { file: 'citadel-workspaces/src/lib/citadel-apps/manifest/manifest-rules.ts', text: 'a node tab or page needs a workspace, node or node_tree scope', why: 'tells an app developer which manifest scopes to write; "node" is the scope\'s name' },
  { file: 'citadel-workspace-server-kernel/src/kernel/apps/runtime_wire_calls.rs', text: 'kv get, node', why: 'the name of a recorded call, not a message' },
  { file: 'citadel-workspace-server-kernel/src/kernel/transaction/level_names.rs', text: 'Describe the purpose of this ', why: 'the retired defaults, compared with a stored schema to tell an untouched level from a renamed one; never sent' },
  { file: 'apps/first-party/calendar/core/src/sdk_query.rs', text: 'no node', why: 'answers an app that called the SDK without its `node` argument' },
  { file: 'apps/first-party/calendar/core/src/sdk_rules.rs', text: 'no node', why: 'answers an app that called the SDK without its `node` argument' },
  { file: 'docs/plugins/src/distribution/admin-ux.md', text: 'cargo, npm, node', why: 'lists programs a plugin may run; node is Node.js' },
];

// A new file is read before it is staged, so the answer does not change with the index.
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...SHOWN], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
  .split('\n').filter((f) => READ.test(f) && !NOT_SHOWN.test(f) && (!f.endsWith('.md') || PAGES.test(f)));
const bare = SHOWN.filter((root) => !files.some((f) => f === root || f.startsWith(`${root}/`)) && root !== 'citadel-workspaces/public');
if (bare.length > 0) {
  console.error(`FAIL: nothing to read under ${bare.join(', ')}; has it moved?`);
  process.exit(1);
}

const findings = [];
const used = new Set();
for (const file of files) {
  for (const found of levelWordFindings(readFileSync(join(ROOT, file), 'utf8'), file)) {
    const allowed = ALLOWED.find((a) => a.file === file && found.text.includes(a.text));
    if (allowed) used.add(allowed); else findings.push(`${file}:${found.line}: ${found.text.slice(0, 200)}`);
  }
}
const stale = ALLOWED.filter((a) => !used.has(a)).map((a) => `${a.file}: "${a.text}" is allowed but no longer there; remove the entry`);

if (findings.length > 0 || stale.length > 0) {
  console.error(`FAIL: people are shown "office", "room" or "node".\n\n  ${[...findings, ...stale].join('\n  ')}\n`);
  console.error('Say "space", or name the level from the live schema: getEntityMetadata(...).label through');
  console.error('src/lib/level-text.ts and FocusedTree/level-labels.ts; on the server, schema.label_for(...).');
  process.exit(1);
}
console.log(`ok: ${files.length} files show people no "office", "room" or "node" (${ALLOWED.length} allowed, each with its reason)`);
