// The `vpn` build flag's checks (docs/plans/vpn/09-build-flag.md §9.4), as pure functions of
// cargo's output and a binary's bytes. ci/vpn-build-flag.mjs runs cargo and reads the files.
//
// Here, beside wasm-test-surface.mjs, so it is reachable where CI checks this folder out as the
// root; the parent's own workspaces are checked by the same code from scripts/vpn-build-flag.json.
import { MAGIC } from './wasm-test-surface.mjs';

export const VPN_FEATURE = 'vpn';
/** Every VPN marker begins with this: citadel_proto's `constants::VPN_MARKER`
 * ("citadel-vpn-surface:compiled-in") and the UI section's ("citadel-vpn-surface:ui-section"). */
export const VPN_MARKER_PREFIX = 'citadel-vpn-surface:';

const WORKSPACE_FIELDS = ['dir', 'target', 'declares', 'vpnOnly', 'requireWhenOn', 'forbidAlways'];
const isNames = (v) => Array.isArray(v) && v.every((n) => typeof n === 'string' && n.length > 0);

/** What is wrong with a manifest's shape. `needsCrates`: the SDK's manifest, which alone holds
 * `vpnCrates`, the list of crates no build without the feature may contain. */
export function manifestProblems(manifest, { needsCrates = false } = {}) {
  const problems = [];
  if (typeof manifest.root !== 'string') problems.push('`root` (the directory `dir` is relative to) is missing');
  if (needsCrates && !isNames(manifest.vpnCrates)) problems.push('`vpnCrates` must list crate names');
  if (!Array.isArray(manifest.workspaces) || manifest.workspaces.length === 0) return [...problems, 'names no workspace'];
  for (const ws of manifest.workspaces) {
    for (const field of WORKSPACE_FIELDS) {
      const ok = field === 'dir' || field === 'target' ? typeof ws[field] === 'string' : isNames(ws[field]);
      if (!ok) problems.push(`workspace ${ws.dir ?? '?'}: \`${field}\` is missing or not ${field === 'dir' || field === 'target' ? 'a string' : 'a list of names'}`);
    }
  }
  return problems;
}

/** Crate names in `cargo tree --prefix none --format {p}` output ("name vX (path) (*)"). */
export function crateNames(treeText) {
  return new Set(treeText.split('\n').map((l) => l.trim().split(' ')[0]).filter(Boolean));
}

/** The workspace members of `cargo metadata --no-deps` output that declare the feature. */
export function declaringMembers(metadata) {
  const members = new Set(metadata.workspace_members);
  return metadata.packages.filter((p) => members.has(p.id) && Object.hasOwn(p.features ?? {}, VPN_FEATURE)).map((p) => p.name).sort();
}

const memberNames = (metadata) => {
  const members = new Set(metadata.workspace_members);
  return new Set(metadata.packages.filter((p) => members.has(p.id)).map((p) => p.name));
};

/** `declares` must be exactly the members whose Cargo.toml declares `vpn`, and `vpnOnly` members. */
export function declarationProblems(ws, metadata) {
  const actual = declaringMembers(metadata);
  const listed = new Set(ws.declares);
  const members = memberNames(metadata);
  return [
    ...actual.filter((n) => !listed.has(n)).map((n) => `${ws.dir}: ${n} declares \`vpn\` but is not in its \`declares\`: add it, so its legs run`),
    ...ws.declares.filter((n) => !actual.includes(n)).map((n) => `${ws.dir}: \`declares\` names ${n}, which declares no \`vpn\` feature`),
    ...ws.vpnOnly.filter((n) => !members.has(n)).map((n) => `${ws.dir}: \`vpnOnly\` names ${n}, which is not a member`),
  ];
}

/** `cargo tree` arguments for one state of the flag. Both leave out the VPN-only members (the pure
 * crate, the helper), which are VPN code whatever the feature: off, they would be found where no
 * build brings them; on, they would be found whether or not a declarer brings them. */
export function treeArgs(ws, state) {
  const common = ['tree', '--locked', '--workspace', '-e', 'normal,build', '--target', ws.target, '--prefix', 'none', '--format', '{p}', ...ws.vpnOnly.flatMap((n) => ['--exclude', n])];
  if (state === 'off') return common;
  return [...common, '--features', ws.declares.map((n) => `${n}/${VPN_FEATURE}`).join(',')];
}

/** What is wrong with a graph: off, any VPN crate; on, a required one missing or a forbidden one. */
export function graphProblems({ state, names, ws, vpnCrates }) {
  if (state === 'off') {
    return vpnCrates.filter((c) => names.has(c)).map((c) => `${ws.dir}: ${c} is in the graph with \`vpn\` off (\`cargo tree --target ${ws.target} -i ${c}\` shows who brings it)`);
  }
  return [
    ...ws.requireWhenOn.filter((c) => !names.has(c)).map((c) => `${ws.dir}: ${c} is not in the graph with \`vpn\` on: a declarer does not forward the feature`),
    ...ws.forbidAlways.filter((c) => names.has(c)).map((c) => `${ws.dir}: ${c} is in the ${ws.target} graph even with \`vpn\` on, where it can never be`),
  ];
}

/** The packages a leg runs over, or why it has none to run. */
export function legPlan(ws, only) {
  if (ws.declares.length === 0) return { skip: `no package of ${ws.dir} declares \`vpn\` yet (its \`declares\` is empty)` };
  const packages = only ? ws.declares.filter((n) => only.includes(n)) : [...ws.declares];
  if (packages.length === 0) return { skip: `none of ${only.join(', ')} declares \`vpn\` in ${ws.dir} yet` };
  return { packages };
}

/** The command with its `{packages}` argument replaced by one `-p` per package. */
export function expandCommand(command, packages) {
  return command.flatMap((a) => (a === '{packages}' ? packages.flatMap((p) => ['-p', p]) : [a]));
}

/** `present` if the comma-separated feature list a binary was built with turns the flag on. */
export function expectFromFeatures(features) {
  return features.split(',').map((f) => f.trim()).includes(VPN_FEATURE) ? 'present' : 'absent';
}

function markersIn(bytes) {
  const found = new Set();
  for (let at = bytes.indexOf(VPN_MARKER_PREFIX); at >= 0; at = bytes.indexOf(VPN_MARKER_PREFIX, at + 1)) {
    found.add(/^[\w:-]+/.exec(bytes.subarray(at, at + 80).toString('latin1'))[0]);
  }
  return [...found];
}

/** What is wrong with `files` ([{file, bytes}]) given what the build should hold. `kind` 'native'
 * or 'wasm': each file must be such a binary, and each must hold a marker when present. 'any' (a
 * bundle's chunks): some file must hold `marker` when present. Absent: no file holds any marker. */
export function scanProblems({ files, kind, expect, marker = null }) {
  if (files.length === 0) return ['nothing to scan'];
  const problems = [];
  const holding = [];
  for (const { file, bytes } of files) {
    if (kind !== 'any' && !(bytes.length >= 8 && MAGIC[kind].some((m) => m.every((b, i) => bytes[i] === b)))) {
      problems.push(`${file} is not a ${kind} binary`);
      continue;
    }
    const found = markersIn(bytes);
    const held = marker ? found.includes(marker) : found.length > 0;
    if (held) holding.push(file);
    if (expect === 'absent') problems.push(...found.map((m) => `${file} holds "${m}": VPN code was compiled into a build without the \`vpn\` flag`));
    else if (kind !== 'any' && !held) problems.push(`${file} holds no ${marker ?? VPN_MARKER_PREFIX} marker: built with \`vpn\`, yet no VPN code is in it`);
  }
  if (expect === 'present' && kind === 'any' && holding.length === 0) problems.push(`no file holds ${marker ?? VPN_MARKER_PREFIX}: built with \`vpn\` on, yet nothing under the paths holds it`);
  return problems;
}
