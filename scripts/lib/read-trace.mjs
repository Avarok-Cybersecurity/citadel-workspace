/**
 * Runs a gate traced and stores what it read beside its pass, so the pass holds in any checkout of
 * this box where those reads would give the same bytes. The edge; decisions are read-trace-deps.mjs's.
 *
 * A pass keyed on the whole tree (preflight-stamp.mjs) never survived another person's change: a
 * page-only commit re-ran the cargo gates. Nothing here is declared by hand: a gate that starts to
 * read a new file is keyed on it from its next run.
 *
 *   <stamps>/traced/reads/<id>.json        a list of dependencies, stored once
 *   <stamps>/traced/<gate>/<id>-<digest>.json   a pass over those dependencies' values
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STAMP_MAX_AGE_MS, blobId, envInKey, stampRecord, parseStamp } from './preflight-stamp.mjs';
import { dependencies, lookup } from './read-trace-deps.mjs';

/** Bumped whenever what is noted, or what a note means, changes. */
export const TRACE_FORMAT = 1;
const PRELOAD = pathToFileURL(join(import.meta.dirname, 'read-trace-preload.mjs')).href;
const sha = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Settings that only a compiling cargo reads, and PATH. A gate that starts anything which could
 * read them (a compiler, a program not known here) has no traced pass; where PATH finds git or
 * cargo is a dependency of its own, and the toolchain's versions are in the key.
 */
const NOT_READ_BY_TRACED = /^(PATH|CARGO_INCREMENTAL|CARGO_BUILD_JOBS|CARGO_PROFILE_.*)$/;

/** What a gate is, whatever the tree: its command, the toolchain, the installs and the environment. */
export function gateIdentity({ cmd, args, cwd, env: gateEnv }, entries, env) {
  const tools = entries.filter(([label]) => label.startsWith('tool:'));
  const kept = envInKey(env).filter(([name]) => !NOT_READ_BY_TRACED.test(name));
  return sha(JSON.stringify([TRACE_FORMAT, cmd, args, cwd, envInKey(gateEnv), tools, kept]));
}

/** The environment that traces a child, and `finish()`, which says what it read (read-trace-deps.mjs). */
export function startTrace(root, env) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'preflight-reads-')));
  const real = realpathSync(root);
  const options = [env.NODE_OPTIONS, `--import=${PRELOAD}`].filter(Boolean).join(' ');
  return {
    env: { NODE_OPTIONS: options, PREFLIGHT_READ_TRACE: dir, PREFLIGHT_READ_TRACE_ROOT: real },
    finish() {
      try {
        return dependencies(readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8')));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

function onDisk(root) {
  return (path) => {
    const full = join(root, path);
    let st;
    try { st = statSync(full); } catch { return { kind: 'absent', id: 'absent' }; }
    return st.isDirectory() ? { kind: 'dir', id: `dir ${sha(readdirSync(full).sort().join('\0'))}` } : { kind: 'file', id: blobId(readFileSync(full)) };
  };
}

function onPath(env) {
  return (command) => (env.PATH ?? '').split(delimiter).map((d) => join(d, command)).find((p) => existsSync(p)) ?? 'absent';
}

/** A checkout's lookups, for storing and finding traced passes. */
export const readsOf = (root, world, env) => lookup(world.entries, onDisk(root), onPath(env));

function writeWhole(path, text) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

export function storeTraced({ dir, identity, deps, digestOf, name, hook, now, ms }) {
  const id = sha(JSON.stringify(deps));
  const gate = join(dir, 'traced', identity);
  const reads = join(dir, 'traced', 'reads');
  mkdirSync(gate, { recursive: true });
  mkdirSync(reads, { recursive: true });
  // Rewritten each time: its age says when a pass last used it.
  writeWhole(join(reads, `${id}.json`), JSON.stringify(deps));
  const key = `${id}-${digestOf(deps)}`;
  writeWhole(join(gate, `${key}.json`), `${JSON.stringify(stampRecord(key, name, hook, now, ms))}\n`);
  for (const old of readdirSync(gate)) {
    try {
      if (now - statSync(join(gate, old)).mtimeMs > STAMP_MAX_AGE_MS) rmSync(join(gate, old), { force: true });
    } catch { /* another run cleared it */ }
  }
}

/** The newest traced pass of a gate that holds here, or null. An unreadable one is no pass. */
export function findTraced({ dir, identity, digestOf, now }) {
  const gate = join(dir, 'traced', identity);
  if (!existsSync(gate)) return null;
  const files = readdirSync(gate).filter((name) => name.endsWith('.json'));
  let best = null;
  for (const id of new Set(files.map((name) => name.split('-')[0]))) {
    try {
      const key = `${id}-${digestOf(JSON.parse(readFileSync(join(dir, 'traced', 'reads', `${id}.json`), 'utf8')))}`;
      if (!files.includes(`${key}.json`)) continue;
      const record = parseStamp(readFileSync(join(gate, `${key}.json`), 'utf8'), key, key);
      const holds = record !== null && record.passedAt <= now && now - record.passedAt <= STAMP_MAX_AGE_MS;
      if (holds && (best === null || record.passedAt > best.passedAt)) best = record;
    } catch { /* unreadable or cleared: the gate runs */ }
  }
  return best;
}
