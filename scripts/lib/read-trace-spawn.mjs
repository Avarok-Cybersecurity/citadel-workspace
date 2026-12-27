/**
 * What a command a gate starts depends on, decided from its argv. Pure.
 *
 * A node child is traced itself. git, and the cargo commands that only resolve, are known by their
 * arguments. Anything else may read anything, so the gate that started it is keyed on the whole tree.
 */
import { basename, isAbsolute, relative, resolve } from 'node:path';

/** Programs that read nothing of a checkout. */
const READS_NOTHING = new Set(['ps', 'uname', 'sw_vers', 'kill', 'sleep', 'true', 'false']);
/** cargo commands that compile nothing: they read manifests, locks, configuration, and which .rs files exist. */
const CARGO_RESOLVES = new Set(['tree', 'metadata', 'deny', '--version', '-V', '-vV']);
const FIND_NAMES = new Set(['-name', '-type', '-maxdepth', '-mindepth', '-path', '-o', '-or', '-a', '-and', '-not', '-prune', '-print', '-print0']);
const LS_FILES_NAMES = /^(-z|-c|-o|--cached|--others|--exclude-standard|--full-name)$/;
const GREP_PLAIN = /^(-[nlhHIEFwicqoz]+|--no-color|--name-only|--null|--line-number|--untracked|--full-name)$/;
const REV_PARSE_PLACE = /^(--show-toplevel|--show-prefix|--show-cdup|--is-inside-work-tree|--git-dir|--git-common-dir|--absolute-git-dir)$/;

const inside = (root, path) => { const r = relative(root, path); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

/** The pathspecs of a git command, relative to the root; null where one uses magic or leaves the root. */
function pathspecs(root, cwd, specs) {
  const out = [];
  for (const spec of specs) {
    if (spec.startsWith(':')) return null;
    const full = resolve(cwd, spec);
    if (!inside(root, full)) return null;
    out.push(relative(root, full));
  }
  return out.length > 0 ? out : [relative(root, cwd)];
}

function git(root, args, cwd) {
  const WORLD = { kind: 'world', path: `git ${args.join(' ').slice(0, 80)}` };
  let at = 0;
  let where = cwd;
  while (args[at]?.startsWith('-')) {
    if (args[at] === '--version') return [];
    if (args[at] === '-C') where = resolve(where, args[at + 1]);
    else if (args[at] !== '-c') return [WORLD];
    at += 2;
  }
  if (!inside(root, where)) return args.some((a) => a.includes(root)) ? [WORLD] : [];
  const [command, ...rest] = args.slice(at);
  const dashes = rest.indexOf('--');
  const before = dashes < 0 ? rest : rest.slice(0, dashes);
  const after = dashes < 0 ? [] : rest.slice(dashes + 1);
  if (command === 'rev-parse') return rest.every((a) => REV_PARSE_PLACE.test(a)) ? [] : [WORLD];
  if (command === 'ls-files') {
    const flags = before.filter((a) => a.startsWith('-'));
    if (!flags.every((f) => LS_FILES_NAMES.test(f))) return [WORLD];
    // Untracked files without this flag include the ignored ones, which `names` leaves out.
    if (flags.some((f) => f === '-o' || f === '--others') && !flags.includes('--exclude-standard')) return [WORLD];
    const specs = pathspecs(root, where, [...before.filter((a) => !a.startsWith('-')), ...after]);
    return specs === null ? [WORLD] : [{ kind: 'names', specs }];
  }
  if (command === 'grep') {
    const flags = [];
    const plain = [];
    for (let i = 0; i < before.length; i++) {
      if (before[i] === '-e') i++;
      else if (before[i].startsWith('-')) flags.push(before[i]);
      else plain.push(before[i]);
    }
    // More than a pattern before `--` may be a revision; that is not the checkout's content.
    if (!flags.every((f) => GREP_PLAIN.test(f)) || plain.length > (before.includes('-e') ? 0 : 1)) return [WORLD];
    const specs = pathspecs(root, where, after);
    return specs === null ? [WORLD] : [{ kind: 'matching', specs }];
  }
  return [WORLD];
}

/** `find` by name and type lists trees; any other test reads more than names, and an action does anything. */
function find(args, cwd) {
  const at = args.findIndex((a) => /^[-(!]/.test(a));
  const roots = at < 0 ? args : args.slice(0, at);
  const tests = at < 0 ? [] : args.slice(at).filter((a) => a.startsWith('-'));
  if (roots.length === 0 || !tests.every((t) => FIND_NAMES.has(t))) return null;
  return roots.map((r) => ({ kind: 'tree-listing', path: resolve(cwd, r) }));
}

/** `sh -c "a && b"` as commands, or null when it holds anything but plain words. */
function shellWords(body) {
  if (!/^[\w@%+=:,./ &*"'-]*$/.test(body) || /(^|[^&])&([^&]|$)/.test(body)) return null;
  const commands = body.split('&&').map((c) => [...c.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]));
  return commands.every((c) => c.length > 0 && !/=/.test(c[0])) ? commands : null;
}

/**
 * @param {{ root: string, file: string, args: string[], cwd: string, traced: boolean, isNode: (file: string) => boolean }} started
 *   traced: whether the child's environment carries the tracer; isNode: whether `file` runs in node (itself, or a node script)
 * @returns {{ kind: string, specs?: string[], path?: string }[]}
 */
export function dependenciesOf({ root, file, args, cwd, traced, isNode }) {
  const name = basename(file);
  const WORLD = { kind: 'world', path: [name, ...args].join(' ').slice(0, 80) };
  if (isNode(file)) {
    // `node --check` parses its file without running it, so the child has nothing to trace.
    if (args[0] === '--check' || args[0] === '-c') return args.slice(1).filter((a) => !a.startsWith('-')).map((a) => ({ kind: 'content', path: resolve(cwd, a) }));
    return traced ? [] : [WORLD];
  }
  if ((name === 'sh' || name === 'bash') && args[0] === '-c' && args.length === 2) {
    const commands = shellWords(args[1]);
    if (commands === null) return [WORLD];
    return commands.flatMap(([f, ...rest]) => dependenciesOf({ root, file: f, args: rest, cwd, traced, isNode }));
  }
  if (READS_NOTHING.has(name)) return [];
  if (name === 'git') return git(root, args, cwd).concat({ kind: 'which', path: 'git' });
  // Its version is in the key with the toolchain; without a file it compiles nothing.
  if (name === 'rustc' && (args[0] === '--print' || args[0] === '-vV') && args.length <= 2) return [{ kind: 'which', path: 'rustc' }];
  if (name === 'find') return find(args, cwd) ?? [WORLD];
  // It reads the project it is pointed at, less what portolan.toml excludes, which is every build output a key
  // can hold (preflight-build-traced.test.mjs). deploy/ports/portolan.rev, read by whoever starts it, says which build.
  if (name === 'portolan') {
    const project = args.indexOf('--root') < 0 ? null : resolve(cwd, args[args.indexOf('--root') + 1]);
    if (project === null || args[0] !== 'check') return [WORLD];
    return inside(root, project) ? [{ kind: 'matching', specs: [relative(root, project)] }] : [];
  }
  if (name === 'cargo') {
    const command = args[0]?.startsWith('+') ? args[1] : args[0];
    return CARGO_RESOLVES.has(command) ? [{ kind: 'cargo' }, { kind: 'which', path: 'cargo' }, { kind: 'which', path: `cargo-${command}` }] : [WORLD];
  }
  return [WORLD];
}
