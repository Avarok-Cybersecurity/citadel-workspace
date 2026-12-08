/**
 * The paths a commit or a push changes, as the hooks see them. The git reads for change-tiers.mjs.
 *
 * Paths come back relative to the PARENT checkout: a hook in the UI repo prefixes its own paths
 * with `citadel-workspaces/`, so one set of tier rules serves both repos.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { git } from './overlay.mjs';
import { defaultBranchOf, pushRemote } from './push-remote.mjs';

const ZERO = /^0+$/;

const list = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Staged paths: added, copied, modified, renamed (a deletion leaves nothing to check). */
export function stagedPaths(repo, prefix) {
  const own = list(git(repo, 'diff', '--cached', '--name-only', '--diff-filter=ACMR')).map((p) => prefix + p);
  return [...own, ...insideSubmodules(repo, prefix, ['--cached'])];
}

const GITLINK = '160000';

/**
 * git in submodule `sub`. A hook runs with the PARENT's GIT_DIR (and, at pre-commit, its index)
 * exported, which would aim a submodule read at the parent's objects; git names those variables
 * itself (`rev-parse --local-env-vars`), and they are dropped.
 */
function subGit(sub, ...args) {
  const env = { ...process.env };
  for (const name of list(git(sub, 'rev-parse', '--local-env-vars'))) delete env[name];
  return execFileSync('git', args, { cwd: sub, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/**
 * The files a submodule pointer change changed INSIDE the submodule, as parent paths. A gate reads
 * files, not pointers: the landing bundle imports citadel-internal-service/typescript-client, so a
 * bump that moves it must select the bundle budget, and one that moves only agent Rust must not.
 * Read from the submodule's own repository; a new submodule counts every file it holds.
 */
function insideSubmodules(repo, prefix, diffArgs) {
  const out = [];
  for (const line of list(git(repo, 'diff', '--raw', '--no-abbrev', ...diffArgs))) {
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) \S+\t(.+)$/.exec(line);
    if (!m || m[2] !== GITLINK) continue;
    const [, oldMode, , from, to, path] = m;
    const sub = join(repo, path);
    let names;
    try {
      names = oldMode === GITLINK && !ZERO.test(from) ? subGit(sub, 'diff', '--name-only', from, to) : subGit(sub, 'ls-tree', '-r', '--name-only', to);
    } catch (error) {
      throw new Error(`cannot list what ${path} changed (${from.slice(0, 12)}..${to.slice(0, 12)}) in its checkout: run \`git submodule update --init ${path}\` (${error.message.split('\n')[0]})`);
    }
    out.push(...list(names).map((p) => `${prefix}${path}/${p}`));
  }
  return out;
}

/** The branch a new remote branch is compared against: the remote's default, which a clone records. */
export function remoteDefault(repo, remote) {
  const names = new Set([remote, 'origin']);
  const heads = new Map([...names].map((name) => [name, symbolicRef(repo, `refs/remotes/${name}/HEAD`)]));
  return defaultBranchOf(remote, heads);
}

function symbolicRef(repo, ref) {
  try {
    return git(repo, 'symbolic-ref', '--quiet', ref);
  } catch {
    return null;
  }
}

/** Every configured remote with its url and pushurls (`remote.<name>.url`, `remote.<name>.pushurl`). */
function remotesOf(repo) {
  let config = '';
  try {
    config = git(repo, 'config', '--get-regexp', '^remote\\..*\\.(url|pushurl)$');
  } catch {
    return [];
  }
  const byName = new Map();
  for (const line of list(config)) {
    const m = /^remote\.(.+)\.(?:url|pushurl) (.+)$/.exec(line);
    if (m) byName.set(m[1], [...(byName.get(m[1]) ?? []), m[2]]);
  }
  return [...byName].map(([name, urls]) => ({ name, urls }));
}

/**
 * The commits a push introduces to `remote`: reachable from `localSha` and from no ref of that
 * remote. Each was never gated by a push; every other commit was, when it reached the remote.
 * `boundary` holds the remote-known parents they grow from: empty when no ancestor is on the remote.
 */
function newCommits(repo, remote, localSha) {
  const lines = list(git(repo, 'rev-list', '--boundary', localSha, '--not', `--remotes=${remote}`));
  return {
    commits: lines.filter((l) => !l.startsWith('-')),
    boundary: lines.filter((l) => l.startsWith('-')).map((l) => l.slice(1)),
  };
}

/**
 * Paths changed by the refs a pre-push hook is given on stdin
 * (`<local ref> <local sha> <remote ref> <remote sha>` per line).
 *
 * Only the commits no ref of the remote has yet are judged, diffed from the remote-known
 * commits they grow from. A new branch cut from a release branch used to be diffed against the
 * remote's DEFAULT branch, so the release's own commits -- already gated when they were pushed --
 * were judged again as this push's: a UI-only branch ran the whole agent test suite. A branch
 * whose history the remote has none of still falls back to the merge base with the remote's
 * default branch. A deletion, or a push of commits the remote already has, changes nothing.
 * `remoteArg` is git's `$1`: a remote name, or the URL of a push to a URL (lib/push-remote.mjs).
 */
export function pushedPaths(repo, prefix, remoteArg, stdin) {
  const { remote } = pushRemote(remoteArg, remotesOf(repo));
  const paths = new Set();
  const refs = [];
  for (const line of list(stdin)) {
    const [localRef, localSha, remoteRef] = line.split(/\s+/);
    if (ZERO.test(localSha)) continue;
    refs.push({ localRef, localSha, remoteRef });
    const { commits, boundary } = newCommits(repo, remote, localSha);
    if (commits.length === 0) continue;
    const bases = boundary.length > 0 ? boundary : [git(repo, 'merge-base', localSha, remoteDefault(repo, remote))];
    for (const base of bases) {
      for (const p of list(git(repo, 'diff', '--name-only', base, localSha))) paths.add(prefix + p);
      for (const p of insideSubmodules(repo, prefix, [base, localSha])) paths.add(p);
    }
  }
  return { paths: [...paths], refs };
}
