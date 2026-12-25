#!/usr/bin/env node
/**
 * The Permission enum is defined once, in Rust (citadel-workspace-types), and
 * reaches the admin UI as the generated ts-rs union. A hand-written TS enum once
 * mirrored it and drifted — EditTreeStructure and ManageNodeTypes were held by
 * the Owner role on the server but absent from the TS enum entirely, so the
 * permission editor could neither show nor grant them. The mirror is gone; the
 * UI's label table is typed `Record<Permission, string>` over the generated
 * union, so a missing label is a compile error as well as a finding here.
 *
 * This checks five things:
 *   1. every Rust variant is in the generated binding, and nothing else is;
 *   2. every TS member has a human label;
 *   3. every permission appears in exactly one PERMISSION_CATEGORIES group, so
 *      the editor renders all of them.
 *   4. every permission the editor renders is ACTUALLY ENFORCED somewhere in the
 *      server, or is explicitly declared as gated by something else.
 *   5. the seed roles name only real permissions, and the UI keeps no copy of
 *      any role's permissions (the table is live server data).
 *
 * Check 4 exists because matching names are not the same as a working control.
 * `UploadFiles` and `DownloadFiles` passed checks 1-3 for their whole life --
 * both enums, both labelled, both in the "Files" category with allowed/total
 * badges -- while the server consulted neither: every file transfer was
 * auto-accepted behind one global boolean. A read-only Guest could push files
 * into server storage and pull them back out, and the matrix showed an operator
 * a control that did nothing.
 *
 * A permission with no server reference is not automatically a bug: several are
 * genuinely enforced under a different variant's name. But that has to be
 * DECLARED, in GATED_BY below, with what actually gates it -- so the next
 * unenforced permission has to be justified rather than merely named.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const rust = readFileSync('citadel-workspace-types/src/structs.rs', 'utf8');
const ts = readFileSync(
  'citadel-workspaces/src/lib/permissions-service/types.ts',
  'utf8',
);

const enumBody = /pub enum Permission \{([\s\S]*?)\n\}/.exec(rust);
if (!enumBody) throw new Error('could not locate `pub enum Permission` in structs.rs');
const rustVariants = [...enumBody[1].matchAll(/^\s*(\w+),/gm)].map((m) => m[1]);

const binding = readFileSync('citadel-workspace-types/bindings/Permission.ts', 'utf8');
const unionBody = /export type Permission = ([^;]*);/.exec(binding);
if (!unionBody) throw new Error('could not locate `export type Permission` in bindings/Permission.ts');
const generated = new Set([...unionBody[1].matchAll(/"(\w+)"/g)].map((m) => m[1]));

const labelBlock = /PERMISSION_LABELS[\s\S]*?\n\};/.exec(ts)?.[0] ?? '';
if (labelBlock === '') throw new Error('could not locate PERMISSION_LABELS in types.ts');
const labelled = new Set([...labelBlock.matchAll(/^\s*(\w+):\s*'/gm)].map((m) => m[1]));

const categoryBlock = /PERMISSION_CATEGORIES[\s\S]*?\n\} as const;/.exec(ts)?.[0] ?? '';
if (categoryBlock === '') throw new Error('could not locate PERMISSION_CATEGORIES in types.ts');
const categorised = [...categoryBlock.matchAll(/permissions:\s*\[([\s\S]*?)\]/g)]
  .flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((n) => n[1]));

const problems = [];

for (const variant of rustVariants) {
  if (!generated.has(variant)) {
    problems.push(`${variant}: in the Rust enum, missing from the generated binding (regenerate the bindings)`);
    continue;
  }
  if (!labelled.has(variant)) {
    problems.push(`${variant}: no entry in PERMISSION_LABELS`);
  }
  const seen = categorised.filter((p) => p === variant).length;
  if (seen === 0) {
    problems.push(
      `${variant}: not in any PERMISSION_CATEGORIES group, so the permission editor cannot grant it`,
    );
  } else if (seen > 1) {
    problems.push(`${variant}: appears in ${seen} PERMISSION_CATEGORIES groups`);
  }
}

for (const member of generated) {
  if (!rustVariants.includes(member)) {
    problems.push(`${member}: in the generated binding but not in the Rust enum (regenerate the bindings)`);
  }
}
for (const member of labelled) {
  if (!rustVariants.includes(member)) problems.push(`${member}: labelled in PERMISSION_LABELS but not a Rust variant`);
}

// ---------------------------------------------------------------------------
// Role definitions. The server decides access, and since roles became editable
// the table is data: each workspace's lives on the server and the UI reads it
// live. Three copies of the role model once existed and all three disagreed —
// the UI offered Member "EditContent", which the server refused, and offered
// Owner a set that omitted permissions the server granted it. So the UI keeps
// NO copy now, and this checks that it does not grow one back.
//
// What remains to compare is the seed table every workspace starts with, which
// `citadel-workspace-types/tests/role_table.rs` exports to bindings/seed_roles.json
// (the bindings gate keeps it committed and current): every permission it names
// must be a Rust variant, so a renamed variant cannot leave a seed granting
// something that no longer exists.
// ---------------------------------------------------------------------------

const SEEDS = 'citadel-workspace-types/bindings/seed_roles.json';
const seeds = JSON.parse(readFileSync(SEEDS, 'utf8'));
if (!Array.isArray(seeds) || seeds.length === 0) throw new Error(`${SEEDS} holds no roles`);
for (const id of ['owner', 'admin', 'member', 'guest']) {
  if (!seeds.some((role) => role.id === id)) problems.push(`seed ${id}: missing from ${SEEDS}`);
}
for (const role of seeds) {
  for (const perm of role.permissions) {
    if (!rustVariants.includes(perm)) {
      problems.push(`seed ${role.id}: grants ${perm}, which is not a Rust Permission variant`);
    }
  }
}

const uiFiles = execFileSync(
  'find',
  ['citadel-workspaces/src', '-name', '*.ts', '-o', '-name', '*.tsx'],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter(Boolean);
if (uiFiles.length === 0) throw new Error('found no UI sources under citadel-workspaces/src');
for (const file of uiFiles) {
  if (readFileSync(file, 'utf8').includes('ROLE_DEFAULT_PERMISSIONS')) {
    problems.push(
      `${file}: names ROLE_DEFAULT_PERMISSIONS — a role's permissions come from the live table, not a UI copy`,
    );
  }
}

// --- 4. enforcement ---------------------------------------------------------
//
// Each entry says what actually gates the operation this permission names. An
// entry is required for every rendered permission the server never mentions.
const GATED_BY = {
  // Enforced under a broader variant chosen by what the update changes.
  UpdateNode: 'EditTreeStructure / EditMdx in async_node_ops::update_node',
  EditNodeConfig: 'EditTreeStructure / EditMdx in async_node_ops::update_node',
  // UpdateNodeSettings has no entry since installing an app for anyone but oneself takes it on
  // the scope's node (kernel::apps::install::decide_install).
  AddNode: 'CreateNode in async_domain_server_ops',
  // EditContent has no entry since an app's shared store (`storage.scope`) takes it for a write
  // (command_processor/apps_call_storage.rs).
  // ReadMessages has no entry since kernel::apps::rules named it: an app's `chat.read` takes it
  // (enforced once the apps call handler dispatches through those rules). A member's own reads
  // are still gated on ViewContent (group_access::authorize_group_read), not on this toggle.
  ManageNodeMembers: 'AddUsers / RemoveUsers in async_domain_server_ops',
  // No such operation exists in the server yet. Listed so the matrix showing a
  // toggle for it is a known, deliberate gap rather than an unnoticed one.
  ManageDomains: 'NOT IMPLEMENTED - no domain-management operation exists',
  ConfigureSystem: 'NOT IMPLEMENTED - no system-configuration operation exists',
  // The workspace server's signed VPN list is the operation it gates, and the server does not
  // send that list yet (VPN plan, 03 §3.4).
  UseVpn: 'NOT IMPLEMENTED - the server sends no VPN server list yet',
};

// Comments are stripped first, and that is not a detail. This check's own
// negative control caught it: reverting the file-transfer enforcement still
// left `Permission::UploadFiles` matching, because `may_transfer`'s doc comment
// names it. A permission "enforced" by prose is exactly the failure this gate
// exists to catch, so prose must not count.
//
// Test code is left out for the same reason: a test that names a permission
// proves nothing about the server refusing without it. So only sources compiled
// into the server count -- not `#[cfg(test)]` modules, inline or in files of
// their own, and not test-named files (`*_tests.rs`, `tests.rs`, `test_*.rs`).
const KERNEL_SRC = 'citadel-workspace-server-kernel/src';
const rustFiles = execFileSync(
  'find',
  [KERNEL_SRC, '-name', '*.rs', '-not', '-path', '*/target/*'],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter(Boolean);

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n');

const TEST_ATTR = /#\[cfg\((?:test|all\(test[^)]*\)|any\(test[^)]*\))\)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*([;{])/g;

/** `code` without its inline `#[cfg(test)] mod x { ... }` blocks, and the names of its `#[cfg(test)] mod x;` files. */
function withoutTestModules(code) {
  const files = [];
  let out = '';
  let from = 0;
  for (const m of code.matchAll(TEST_ATTR)) {
    if (m.index < from) continue;
    if (m[2] === ';') {
      files.push(m[1]);
      continue;
    }
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < code.length; i++) {
      if (code[i] === '{') depth++;
      else if (code[i] === '}' && --depth === 0) break;
    }
    out += code.slice(from, m.index);
    from = i + 1;
  }
  return { code: out + code.slice(from), files };
}

/** Where `mod name;` declared in `file` lives. */
const moduleDir = (file) => (/(?:^|\/)(?:mod|lib|main)\.rs$/.test(file) ? file.replace(/[^/]+$/, '') : file.replace(/\.rs$/, '/'));
const isTestNamed = (file) => /(?:^|\/)(?:\w+_tests|tests|test_\w+)\.rs$/.test(file);

const testFiles = new Set();
const serverCode = new Map();
for (const file of rustFiles) {
  const { code, files } = withoutTestModules(stripComments(readFileSync(file, 'utf8')));
  serverCode.set(file, code);
  for (const name of files) for (const f of [`${moduleDir(file)}${name}.rs`, `${moduleDir(file)}${name}/mod.rs`]) testFiles.add(f);
}
const underTest = (file) =>
  isTestNamed(file) || [...testFiles].some((t) => file === t || file.startsWith(t.replace(/(?:mod)?\.rs$/, '').replace(/\/?$/, '/')));

const enforced = new Set();
for (const [file, code] of serverCode) {
  if (underTest(file)) continue;
  for (const m of code.matchAll(/Permission::([A-Za-z0-9]+)/g)) enforced.add(m[1]);
}

for (const perm of new Set(categorised)) {
  if (enforced.has(perm)) {
    if (GATED_BY[perm]) {
      problems.push(
        `${perm}: the server enforces it directly, so its GATED_BY entry is stale — remove it`,
      );
    }
    continue;
  }
  if (!GATED_BY[perm]) {
    problems.push(
      `${perm}: rendered as a grantable toggle but never referenced in the server. ` +
        `Either enforce it, or add a GATED_BY entry naming what does.`,
    );
  }
}

if (problems.length > 0) {
  console.error('Permission enum parity (Rust <-> TypeScript):\n');
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    `\n${problems.length} problem(s). The Rust enum in citadel-workspace-types is authoritative.`,
  );
  process.exit(1);
}

console.log(
  `Permission parity OK: ${rustVariants.length} variants agree across Rust and TypeScript; ${seeds.length} seed roles name only real variants.`,
);
