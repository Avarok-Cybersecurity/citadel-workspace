/**
 * Which files a gate reads, heard at `node:fs`: every function that can read is wrapped, and each
 * call notes what it depended on (a file's content, a directory's listing, whether a path exists).
 * Loaded into a gate by read-trace-preload.mjs; what the notes mean is read-trace-deps.mjs's.
 */
import fs from 'node:fs';
import { dirname, join, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** How each reading function depends on its first argument. A name in neither table fails read-trace.test.mjs. */
export const READS = {
  content: ['readFile', 'open', 'createReadStream', 'copyFile', 'readlink', 'openAsBlob'],
  tree: ['cp'],
  listing: ['readdir', 'opendir'],
  exists: ['exists', 'access', 'stat', 'lstat', 'realpath'],
  // What it matches is not worked out here, so a gate that uses it is keyed on the whole tree.
  world: ['glob'],
};

/** Functions of node:fs that read no path's content, or only through one of the above. */
export const NOT_READS = ['appendFile', 'chmod', 'chown', 'close', 'createWriteStream', 'fchmod', 'fchown', 'fdatasync', 'fstat', 'fsync',
  'ftruncate', 'futimes', 'lchmod', 'lchown', 'link', 'lutimes', 'mkdir', 'mkdtemp', 'mkdtempDisposable', 'read', 'readv', 'rename', 'rm',
  'rmdir', 'statfs', 'symlink', 'truncate', 'unlink', 'unwatchFile', 'utimes', 'watch', 'watchFile', 'write', 'writeFile', 'writev',
  '_toUnixTimestamp', 'Dir', 'Dirent', 'FileReadStream', 'FileWriteStream', 'ReadStream', 'Stats', 'WriteStream', 'Utf8Stream'];

const CONTENT_FACTS = ['size', 'blocks'];
/** When a file was written is in no key; what a gate takes from it (is this older than that) is about content. */
const TIME_FACTS = ['mtimeMs', 'ctimeMs', 'birthtimeMs', 'atimeMs', 'mtimeNs', 'ctimeNs', 'mtime', 'ctime'];

/** An absolute path for a path argument, or null for a descriptor or a FileHandle (noted when it was opened). */
export function pathOf(value) {
  if (typeof value === 'string') return resolve(value);
  if (value instanceof URL) return fileURLToPath(value);
  if (Buffer.isBuffer(value)) return resolve(value.toString());
  return null;
}

const writesOnly = (flags) => typeof flags === 'string' && /^[wa]/.test(flags) && !flags.includes('+');

/**
 * Wraps `node:fs` in place.
 * @param {(kind: string, path: string) => void} heard absolute paths; also called with a path's real location when a link leads elsewhere
 */
export function traceFs(heard) {
  const realpath = fs.realpathSync.native.bind(fs.realpathSync);
  const real = new Map();
  const realDir = (dir) => {
    if (!real.has(dir)) {
      let found = dir;
      try { found = realpath(dir); } catch { /* absent: the path itself is the note */ }
      real.set(dir, found);
    }
    return real.get(dir);
  };
  const note = (kind, path) => {
    heard(kind, path);
    let target = join(realDir(dirname(path)), basename(path));
    try { target = realpath(target); } catch { /* absent, or a link to nothing */ }
    if (target !== path) heard(kind, target);
  };
  /** A Stats tells whether a path exists at once, and what is in it (or when it was written) only when asked. */
  const watchFacts = (stats, path) => {
    if (stats === null || typeof stats !== 'object') return stats;
    const watch = (name, kind) => {
      const value = stats[name];
      if (value === undefined) return;
      Object.defineProperty(stats, name, { configurable: true, enumerable: true, get: () => { note(kind, path); return value; },
        set: (v) => Object.defineProperty(stats, name, { configurable: true, enumerable: true, writable: true, value: v }) });
    };
    const kind = stats.isDirectory() ? 'listing' : 'content';
    for (const name of [...CONTENT_FACTS, ...TIME_FACTS]) watch(name, kind);
    return stats;
  };
  const wrap = (owner, name, kind) => {
    const original = owner[name];
    if (typeof original !== 'function') return;
    const stats = /^l?stat/.test(name);
    const wrapped = function (...args) {
      const path = pathOf(args[0]);
      const opens = /^open(Sync)?$/.test(name);
      if (path === null || (opens && writesOnly(args[1]))) return Reflect.apply(original, this ?? owner, args);
      const deep = kind === 'listing' && args[1]?.recursive === true;
      note(deep ? 'tree-listing' : kind, path);
      if (stats && typeof args.at(-1) === 'function') {
        const done = args.at(-1);
        args[args.length - 1] = (error, value) => done(error, watchFacts(value, path));
      }
      const result = Reflect.apply(original, this ?? owner, args);
      if (!stats) return result;
      return typeof result?.then === 'function' ? result.then((value) => watchFacts(value, path)) : watchFacts(result, path);
    };
    // realpath.native, and exists' promisify form, are functions of their own.
    for (const key of Reflect.ownKeys(original)) {
      if (['length', 'name', 'prototype'].includes(key)) continue;
      const extra = original[key];
      wrapped[key] = typeof extra === 'function' ? function (...args) { const p = pathOf(args[0]); if (p !== null) note(kind, p); return Reflect.apply(extra, this, args); } : extra;
    }
    owner[name] = wrapped;
  };
  for (const [kind, names] of Object.entries(READS)) {
    for (const name of names) {
      wrap(fs, name, kind);
      wrap(fs, `${name}Sync`, kind);
      wrap(fs.promises, name, kind);
    }
  }
}
