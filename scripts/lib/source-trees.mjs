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
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * @param {string} root the checkout  @param {string} area the folder holding every path
 * @param {string[]} paths folders or files, relative to `area`; '' is the area itself
 * @returns {string[]} one object id per path. Throws when a path holds no source.
 */
export function sourceTreeIds(root, area, paths) {
  const scratch = mkdtempSync(join(tmpdir(), 'source-trees-'));
  try {
    const index = join(scratch, 'index');
    const git = (...args) => execFileSync('git', args, { cwd: root, env: { ...process.env, GIT_INDEX_FILE: index }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    copyFileSync(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'index'], { cwd: root, encoding: 'utf8' }).trim(), index);
    git('add', '--all', '--', area);
    const tree = git('write-tree', `--prefix=${area}/`);
    return paths.map((path) => {
      try {
        return path === '' ? tree : git('rev-parse', '--verify', '--quiet', `${tree}:${path}`);
      } catch {
        throw new Error(`${area}/${path} holds no source in this checkout`);
      }
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
