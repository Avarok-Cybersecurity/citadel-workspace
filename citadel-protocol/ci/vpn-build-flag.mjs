#!/usr/bin/env node
// The `vpn` build flag's CI checks (docs/plans/vpn/09-build-flag.md §9.4). The logic is in
// vpn-build-flag-core.mjs; this runs cargo and reads files.
//
//   vpn-build-flag.mjs graph --manifest <json>
//       per workspace: `declares` is what Cargo.toml declares; with the flag off no crate of
//       `vpnCrates` (ci/vpn-build-flag.json) is in `cargo tree`; on, `requireWhenOn` all are and
//       `forbidAlways` none is.
//   vpn-build-flag.mjs run --manifest <json> --workspace <dir> [--only a,b] -- <command...>
//       runs the command in that workspace, `{packages}` replaced by `-p` per declarer; when no
//       package declares `vpn` yet, says so (a notice in the run) and runs nothing.
//   vpn-build-flag.mjs scan (--native|--wasm|--any) (--expect absent|present | --built-with <features>)
//                           [--marker <m>] <path...>
//       absent: no file holds a citadel-vpn-surface: marker; present: each binary (or, for --any,
//       some file under the paths) holds one (`--marker`: that one).
//
// A manifest's `dir`s are relative to its `root`, itself relative to the manifest's directory.
import { appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  crateNames, declarationProblems, expandCommand, expectFromFeatures, graphProblems, legPlan, manifestProblems, scanProblems, treeArgs,
} from './vpn-build-flag-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const die = (message, code = 2) => {
  console.error(`vpn-build-flag: ${message}`);
  process.exit(code);
};
const fail = (problems) => {
  problems.forEach((p) => console.error(`::error::${p}`));
  process.exit(1);
};
const summary = (line) => process.env.GITHUB_STEP_SUMMARY && appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);

function loadManifest(file, needsCrates) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const problems = manifestProblems(manifest, { needsCrates });
  if (problems.length > 0) fail(problems.map((p) => `${file}: ${p}`));
  return { ...manifest, base: resolve(dirname(file), manifest.root) };
}

function cargo(cwd, args) {
  const r = spawnSync('cargo', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) fail([`cargo ${args.join(' ')} failed in ${cwd} (exit ${r.status}):\n${r.stderr}`]);
  return r.stdout;
}

function graph(manifestFile) {
  const { vpnCrates } = loadManifest(join(HERE, 'vpn-build-flag.json'), true);
  const manifest = loadManifest(manifestFile, false);
  const problems = [];
  summary('| workspace | declares `vpn` | off: VPN crates | on: required present |\n|---|---|---|---|');
  for (const ws of manifest.workspaces) {
    const cwd = join(manifest.base, ws.dir);
    const metadata = JSON.parse(cargo(cwd, ['metadata', '--locked', '--format-version', '1', '--no-deps']));
    const declared = declarationProblems(ws, metadata);
    problems.push(...declared);
    const off = graphProblems({ state: 'off', names: crateNames(cargo(cwd, treeArgs(ws, 'off'))), ws, vpnCrates });
    problems.push(...off);
    let onCell = 'not checkable: nothing declares `vpn` yet';
    if (ws.declares.length > 0 && declared.length === 0) {
      const on = graphProblems({ state: 'on', names: crateNames(cargo(cwd, treeArgs(ws, 'on'))), ws, vpnCrates });
      problems.push(...on);
      onCell = on.length === 0 ? `yes (${ws.requireWhenOn.join(', ') || 'none required'})` : 'NO';
    }
    console.log(`${ws.dir}: declares [${ws.declares.join(', ')}]; off ${off.length === 0 ? 'clean' : 'LEAKS'}; on ${onCell}`);
    summary(`| ${ws.dir} | ${ws.declares.join(', ') || 'none'} | ${off.length === 0 ? 'none' : 'FOUND'} | ${onCell} |`);
  }
  if (problems.length > 0) fail(problems);
}

function run(manifestFile, wsDir, only, command) {
  const manifest = loadManifest(manifestFile, false);
  const ws = manifest.workspaces.find((w) => w.dir === wsDir) ?? die(`${manifestFile} names no workspace ${wsDir}`);
  if (command.length === 0) die('no command after --');
  const plan = legPlan(ws, only);
  if (plan.skip) {
    console.log(`::notice::vpn leg not run: ${plan.skip}`);
    return;
  }
  const [bin, ...args] = expandCommand(command, plan.packages);
  console.log(`vpn leg in ${wsDir}: ${bin} ${args.join(' ')}`);
  const r = spawnSync(bin, args, { cwd: join(manifest.base, ws.dir), stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const filesUnder = (path) => (statSync(path).isDirectory() ? readdirSync(path).flatMap((n) => filesUnder(join(path, n))) : [path]);

function scan(opts, paths) {
  const kind = opts.native ? 'native' : opts.wasm ? 'wasm' : opts.any ? 'any' : die('name --native, --wasm or --any');
  const expect = opts.expect ?? (opts['built-with'] !== undefined ? expectFromFeatures(opts['built-with']) : die('name --expect or --built-with'));
  if (expect !== 'absent' && expect !== 'present') die('--expect is absent or present');
  const files = paths.flatMap(filesUnder).map((file) => ({ file, bytes: readFileSync(file) }));
  const problems = scanProblems({ files, kind, expect, marker: opts.marker ?? null });
  if (problems.length > 0) fail(problems);
  console.log(`vpn-build-flag: ${files.length} file(s), VPN marker ${expect} as the build's flag requires.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  const dash = rest.indexOf('--');
  const flags = dash >= 0 ? rest.slice(0, dash) : rest;
  const opts = {};
  const positional = [];
  for (let i = 0; i < flags.length; i += 1) {
    const name = flags[i].startsWith('--') ? flags[i].slice(2) : null;
    if (name === null) positional.push(flags[i]);
    else if (['native', 'wasm', 'any'].includes(name)) opts[name] = true;
    else opts[name] = flags[(i += 1)] ?? die(`--${name} needs a value`);
  }
  if (mode === 'graph') graph(opts.manifest ?? die('--manifest is required'));
  else if (mode === 'run') run(opts.manifest ?? die('--manifest is required'), opts.workspace ?? die('--workspace is required'), opts.only ? opts.only.split(',') : null, dash >= 0 ? rest.slice(dash + 1) : []);
  else if (mode === 'scan') scan(opts, positional.length > 0 ? positional : die('name at least one path'));
  else die('usage: vpn-build-flag.mjs graph|run|scan ... (see the head of this file)');
}
