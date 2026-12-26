/**
 * The git side of exporting a folder (scripts/monorepo-export.mjs). It reads this repository,
 * fetches the upstream one into a clone, and leaves a local branch there. It never pushes, and
 * never touches a work tree: the branch is made from objects, so it is the committed folder byte
 * for byte, whatever filters or ignores either checkout has.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { standaloneManifest } from './export-manifest.mjs';
import { exportMessage, parseCommits } from './export-message.mjs';
import { parseNumstat } from './export-report.mjs';

const MAX = 1 << 30;

export function gitAt(dir, args, { input, env, raw = false } = {}) {
  const out = execFileSync('git', ['-C', dir, ...args], { input, maxBuffer: MAX, env: { ...process.env, ...env }, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  return raw ? out : out.toString('utf8').replace(/\n$/, '');
}

function commitIn(dir, sha, whose) {
  try { return gitAt(dir, ['rev-parse', '--verify', '-q', `${sha}^{commit}`]); } catch { throw new Error(`${sha} is not a commit of ${whose}`); }
}

function folderTree(root, rev, folder) {
  const entry = gitAt(root, ['ls-tree', '-d', '--format=%(objecttype) %(objectname)', rev, '--', folder]);
  if (!entry.startsWith('tree ')) throw new Error(`there is no folder ${folder} at ${rev}`);
  return entry.slice('tree '.length);
}

/** The folder at `rev`, as a tree in `clone`'s object store, with its manifests made standalone. */
function exportedTree({ root, clone, folder, rev }) {
  const tree = folderTree(root, rev, folder);
  const objects = gitAt(root, ['rev-list', '--objects', tree]).split('\n').map((l) => l.split(' ')[0]).join('\n');
  gitAt(clone, ['unpack-objects', '-q'], { input: gitAt(root, ['pack-objects', '-q', '--stdout'], { input: `${objects}\n`, raw: true }) });
  const files = gitAt(clone, ['ls-tree', '-r', '-z', tree]).split('\0').filter(Boolean).map((l) => /^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(l)).filter(Boolean);
  const changed = files.filter(([, , , path]) => /(^|\/)Cargo\.toml$/.test(path)).flatMap(([, mode, blob, path]) => {
    const text = gitAt(clone, ['cat-file', 'blob', blob], { raw: true }).toString('utf8');
    const out = standaloneManifest(text, path);
    return out === text ? [] : [`${mode} ${gitAt(clone, ['hash-object', '-w', '--stdin'], { input: out })}\t${path}`];
  });
  if (changed.length === 0) return tree;
  const dir = mkdtempSync(join(tmpdir(), 'monorepo-index-'));
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    gitAt(clone, ['read-tree', tree], { env });
    gitAt(clone, ['update-index', '--index-info'], { env, input: `${changed.join('\n')}\n` });
    return gitAt(clone, ['write-tree'], { env });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What changed in the folder since its base, and the commits that did it, oldest first. */
export function changeSince(root, { folder, repo, base }) {
  const now = folderTree(root, 'HEAD', folder);
  const was = base.parent === null ? foldedTree(root, repo, base) : folderTree(root, commitIn(root, base.parent, 'this repository'), folder);
  const range = base.parent === null ? 'HEAD' : `${base.parent}..HEAD`;
  return {
    rows: parseNumstat(gitAt(root, ['diff', '--numstat', '-z', '-M', was, now])),
    commits: parseCommits(gitAt(root, ['log', '--reverse', '--no-merges', '--format=%H%x00%s%x1e', range, '--', folder])),
  };
}

/** The tree that was folded in. A clone made after a squash merge may not have its objects. */
function foldedTree(root, repo, { tree, upstream }) {
  try { gitAt(root, ['rev-list', '--objects', '--quiet', tree]); } catch {
    throw new Error(`this clone does not hold the folded tree ${tree}; fetch it first:\n  git fetch https://github.com/${repo} ${upstream}`);
  }
  return tree;
}

/** The base `{ parent, upstream, tree }` once folder and repository hold the same tree there; throws otherwise. */
export function agreedBase({ root, clone, entry, parent, upstream }) {
  commitIn(root, parent, 'this repository');
  commitIn(clone, upstream, entry.repo);
  const tree = gitAt(clone, ['rev-parse', `${upstream}^{tree}`]);
  if (exportedTree({ root, clone, folder: entry.folder, rev: parent }) !== tree) {
    throw new Error(`${entry.folder}/ at ${parent} and ${entry.repo} at ${upstream} hold different trees, so they are not a base`);
  }
  return { parent, upstream, tree };
}

/** Throws unless the recorded base is what the repository holds at that commit. */
function checkBase({ root, clone, entry }) {
  const { base } = entry;
  const tree = base.parent === null ? gitAt(clone, ['rev-parse', `${base.upstream}^{tree}`]) : agreedBase({ root, clone, entry, ...base }).tree;
  if (tree !== base.tree) throw new Error(`${entry.folder}: the recorded tree ${base.tree} is not ${entry.repo}@${base.upstream}'s, ${tree}`);
}

/** Leaves branch `name` in `clone`: one commit on the upstream tip whose tree is the folder. */
export function exportBranch({ root, clone, entry, parentRepo, name }) {
  const { folder, repo, branch, base } = entry;
  if (gitAt(root, ['status', '--porcelain', '--', folder]) !== '') throw new Error(`${folder}/ has uncommitted changes, which an export would leave out`);
  gitAt(clone, ['fetch', '-q', 'origin', branch]);
  const tip = gitAt(clone, ['rev-parse', 'FETCH_HEAD']);
  commitIn(clone, base.upstream, repo);
  if (tip !== base.upstream) {
    const missing = gitAt(clone, ['log', '--oneline', `${base.upstream}..${tip}`]);
    throw new Error(`${repo} ${branch} has ${missing.split('\n').filter(Boolean).length} commit(s) not imported into ${folder}/; exporting now would revert them:\n${missing}`);
  }
  if (gitAt(clone, ['for-each-ref', `refs/heads/${name}`]) !== '') throw new Error(`branch ${name} exists in ${clone}`);
  checkBase({ root, clone, entry });
  const head = gitAt(root, ['rev-parse', 'HEAD']);
  const { commits } = changeSince(root, entry);
  const message = exportMessage({ parentRepo, folder, from: base.parent, to: head, commits });
  const tree = exportedTree({ root, clone, folder, rev: 'HEAD' });
  // commit-tree ignores commit.gpgsign, so the setting is read and passed on.
  const sign = gitAt(clone, ['config', '--default', 'false', '--type=bool', '--get', 'commit.gpgsign']) === 'true' ? ['-S'] : [];
  const commit = gitAt(clone, ['commit-tree', tree, '-p', tip, ...sign, '-F', '-'], { input: message });
  gitAt(clone, ['branch', name, commit]);
  return { commit, tree, head, commits: commits.length };
}
