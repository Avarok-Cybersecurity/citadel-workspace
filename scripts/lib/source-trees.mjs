/**
 * The git object id of a folder or file of this checkout AS IT STANDS ON DISK: what
 * `git rev-parse HEAD:<path>` would print if everything there were committed.
 *
 * The WASM staleness gates compare these with what the stamps beside the committed binaries name
 * (the writers, lib/wasm-pkg.sh and lib/agent-wasm-pkg.sh, refuse an uncommitted source and take
 * the same ids from HEAD). Read from disk rather than from HEAD because a source edit and the
 * binary it needs are now one commit: judged by HEAD, the edit would pass until it was committed.
 * Ignored files (build outputs) are not source and are left out, as they are from a commit.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';

/** The paths a list names (scripts/wasm-source-trees.txt, scripts/agent-source-trees.txt), in order. */
export function listedPaths(listFile) {
  const paths = readFileSync(listFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  if (paths.length === 0) throw new Error(`${listFile} names nothing`);
  return paths;
}

/**
 * @param {string} root the checkout  @param {string} area the folder the paths are relative to
 * @param {string[]} paths folders or files; '.' is the area itself, '../x' is beside it
 * @param {string[]} unshipped git pathspecs, from the root, of what lies under those paths and
 *   reaches no binary (lib/in-no-agent.mjs notInABinary): left out before anything is hashed, so
 *   a change there moves no id. The caller passes them; an empty list leaves nothing out.
 * @returns {string[]} one object id per path. Throws when a path holds no source.
 */
export function sourceTreeIds(root, area, paths, unshipped) {
  const named = paths.map((path) => posix.join(area, path).replace(/\/$/, ''));
  const missing = named.find((path) => !existsSync(join(root, path)));
  if (missing !== undefined) throw new Error(`${missing} holds no source in this checkout`);
  const scratch = mkdtempSync(join(tmpdir(), 'source-trees-'));
  try {
    const index = join(scratch, 'index');
    const git = (...args) => execFileSync('git', args, { cwd: root, env: { ...process.env, GIT_INDEX_FILE: index }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const real = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'index'], { cwd: root, encoding: 'utf8' }).trim();
    copyFileSync(real, index);
    // The copy is git's stat cache, which git trusts only for entries older than the index file
    // itself ("racy git"). A copy made now is newer than all of them, so a same-size edit in the
    // real index's own second would look clean and move no id. The copy keeps the real one's time.
    const { atime, mtime } = statSync(real);
    utimesSync(index, atime, mtime);
    git('add', '--all', '--', ...named);
    if (unshipped.length > 0) git('rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...unshipped);
    const tree = git('write-tree');
    return named.map((path) => {
      try {
        return git('rev-parse', '--verify', '--quiet', `${tree}:${path}`);
      } catch {
        throw new Error(`${path} holds no source in this checkout`);
      }
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
