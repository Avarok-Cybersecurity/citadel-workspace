/**
 * What a gate read (read-trace-preload.mjs), as dependencies that can be looked up in any checkout's
 * world: the same dependencies with the same values mean the gate would read the same bytes. Pure,
 * but for `disk`, which answers for a path the world does not list (an ignored file).
 */
import { createHash } from 'node:crypto';

const sha = (text) => createHash('sha256').update(text).digest('hex');
const KINDS = new Set(['content', 'listing', 'exists', 'tree', 'tree-listing', 'names', 'matching', 'near', 'cargo', 'which']);
/** Node reads a package.json near each module natively, unheard: every one is every gate's. */
const ALWAYS = JSON.stringify(['near', ['package.json', '*/package.json']]);
const INSTALLED = /(^|\/)node_modules(\/|$)/;

/**
 * @param {string[]} logs  each traced process's log
 * @returns {{ reads: string[] } | { anything: string }} sorted dependencies, or why the gate may have read anything
 */
export function dependencies(logs) {
  const out = new Set([ALWAYS]);
  let processes = 0;
  for (const text of logs) {
    const rows = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    if (rows[0]?.[0] === 'start') {
      processes++;
      if (!rows.some(([kind]) => kind === 'end')) return { anything: 'a process it started was killed, or outlived it' };
    }
    for (const [kind, value] of rows) {
      if (kind === 'start' || kind === 'end') continue;
      if (!KINDS.has(kind)) return { anything: `${kind} ${value}`.trim() };
      // An install is in the key as npm's record of it; git's own files are in no key.
      if (typeof value === 'string' && INSTALLED.test(value)) continue;
      if (kind !== 'which' && typeof value === 'string' && /^\.git(\/|$)/.test(value)) {
        if (kind === 'exists') continue;
        return { anything: `${kind} ${value}` };
      }
      out.add(JSON.stringify([kind, value]));
    }
  }
  return processes > 0 ? { reads: [...out].sort() } : { anything: 'nothing it ran was traced' };
}

/** git's pathspec matching without magic: a directory, or a glob whose `*` crosses `/`. @returns {(path: string) => boolean} */
export function specMatcher(specs) {
  const tests = specs.map((spec) => {
    if (spec === '' || spec === '.') return () => true;
    if (!/[*?[]/.test(spec)) return (path) => path === spec || path.startsWith(`${spec}/`);
    const body = spec.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^');
    const re = new RegExp(`^${body}$`, 's');
    return (path) => re.test(path);
  });
  return (path) => tests.some((t) => t(path));
}

const CARGO_FILE = /(^|\/)(Cargo\.(toml|lock)|rust-toolchain(\.toml)?|\.?(deny|clippy|rustfmt)\.toml)$|(^|\/)\.cargo\//;

/**
 * Looks dependencies up in a world.
 * @param {[string, string][]} entries readWorld()'s
 * @param {(path: string) => { kind: 'absent'|'file'|'dir', id: string }} disk  for a path the world does not list
 * @param {(command: string) => string} which  where PATH finds a command
 * @returns {(deps: string[]) => string} the digest of the dependencies' values
 */
export function lookup(entries, disk, which) {
  const files = new Map();
  /** What git ignores (a build's output, a local .env): `git ls-files` and `git grep` never see it. */
  const ignored = new Set();
  /** What git lists differently from the disk: untracked paths, and tracked ones deleted from it. */
  const unlike = [];
  const dirs = new Map();
  for (const [label, id] of entries) {
    const m = /^(?:file|ignored|envfile):(.*)$/s.exec(label);
    if (label.startsWith('untracked:')) unlike.push([label.slice('untracked:'.length), id]);
    if (m && id === 'deleted') unlike.push([m[1], id]);
    if (!m || id === 'absent' || id === 'deleted') continue;
    files.set(m[1], id);
    if (!label.startsWith('file:')) ignored.add(m[1]);
    const parts = m[1].split('/');
    for (let i = parts.length - 1; i >= 0; i--) {
      const dir = parts.slice(0, i).join('/');
      if (!dirs.has(dir)) dirs.set(dir, new Set());
      dirs.get(dir).add(parts[i]);
    }
  }
  const all = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const under = (dir) => (dir === '' ? all : all.filter(([p]) => p === dir || p.startsWith(`${dir}/`)));
  const names = (rows) => sha(rows.map(([p]) => p).join('\0'));
  const contents = (rows) => sha(rows.map(([p, id]) => `${p}\0${id}`).join('\n'));
  const kindOf = (path) => (files.has(path) ? 'file' : dirs.has(path) ? 'dir' : disk(path).kind);
  const value = (kind, arg) => {
    if (kind === 'exists') return kindOf(arg);
    if (kind === 'content') return files.get(arg) ?? (dirs.has(arg) ? 'dir' : disk(arg).id);
    if (kind === 'listing') return dirs.has(arg) ? sha([...dirs.get(arg)].sort().join('\0')) : disk(arg).id;
    if (kind === 'tree-listing') return dirs.has(arg) ? names(under(arg)) : disk(arg).id;
    if (kind === 'tree') return files.has(arg) || dirs.has(arg) ? contents(under(arg)) : disk(arg).id;
    if (kind === 'which') return which(arg);
    if (kind === 'cargo') return `${contents(all.filter(([p]) => CARGO_FILE.test(p)))} ${names(all.filter(([p]) => p.endsWith('.rs')))}`;
    const match = specMatcher(arg);
    const rows = all.filter(([p]) => (kind === 'near' || !ignored.has(p)) && match(p));
    const git = names(unlike.filter(([p]) => match(p)).sort(([a], [b]) => (a < b ? -1 : 1)));
    return `${kind === 'names' ? names(rows) : contents(rows)} ${git}`;
  };
  const known = new Map();
  return (deps) => {
    const hash = createHash('sha256');
    for (const dep of deps) {
      if (!known.has(dep)) known.set(dep, value(...JSON.parse(dep)));
      hash.update(`${dep}\0${known.get(dep)}\n`);
    }
    return hash.digest('hex');
  };
}
