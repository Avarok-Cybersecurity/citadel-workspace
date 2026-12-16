/**
 * The folders exported to their own public repositories: the entries of scripts/folded-sources.json
 * that have an `export`. An entry's `commit` and `tree` are the state folder and repository last
 * agreed on; `export.parent` is the commit here that held it, or null while that is still the fold
 * (which reaches master squashed with the edits made beside it, so no commit need hold the tree).
 * Pure; nothing has a default.
 */
const FILE = 'folded-sources.json';
const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[\w.-]+\/[\w.-]+$/;

function must(ok, what) {
  if (!ok) throw new Error(`${FILE}: ${what}`);
}

/**
 * @param {string} text the file
 * @returns {{ parentRepo: string, substantial: { shippedLines: number }, folders: { folder: string, repo: string,
 *   branch: string, base: { parent: string|null, upstream: string, tree: string } }[] }}
 */
export function parseConfig(text) {
  const { exports: settings, folded } = JSON.parse(text);
  must(NAME.test(settings?.parentRepo ?? ''), 'exports.parentRepo must be owner/name');
  const lines = settings.substantial?.shippedLines;
  must(Number.isInteger(lines) && lines > 0, 'exports.substantial.shippedLines must be a positive whole number');
  must(Array.isArray(folded), 'folded must be a list');
  const folders = folded.filter((entry) => Object.hasOwn(entry, 'export')).map(({ path: folder, repo, commit, tree, export: to }) => {
    must(typeof folder === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]*[A-Za-z0-9]$/.test(folder) && !folder.includes('..'), `'${folder}' is not a folder inside the repository`);
    must(NAME.test(repo ?? ''), `${folder}: repo must be owner/name`);
    must(SHA.test(commit ?? ''), `${folder}: commit must be a full commit of ${repo}`);
    must(SHA.test(tree ?? ''), `${folder}: tree must be a full tree id`);
    const keys = Object.keys(to ?? {}).sort().join();
    must(keys === 'branch,parent', `${folder}: export needs exactly branch and parent, found ${keys || 'nothing'}`);
    must(/^[\w./-]+$/.test(to.branch ?? ''), `${folder}: export.branch must name a branch`);
    must(to.parent === null || SHA.test(to.parent), `${folder}: export.parent must be a full commit of this repository, or null for the fold itself`);
    return { folder, repo, branch: to.branch, base: { parent: to.parent, upstream: commit, tree } };
  });
  must(new Set(folders.map((f) => f.folder)).size === folders.length, 'a folder is listed twice');
  // A folder inside another exported folder would reach two repositories, each export carrying it.
  for (const { folder } of folders) {
    const outer = folders.find((f) => folder.startsWith(`${f.folder}/`));
    must(!outer, `${folder} is inside ${outer?.folder}, which is exported too: one folder, one repository`);
  }
  return { parentRepo: settings.parentRepo, substantial: settings.substantial, folders };
}

/** The file's text with `folder`'s base replaced. */
export function withBase(text, folder, base) {
  const config = JSON.parse(text);
  const entry = config.folded.find((f) => f.path === folder);
  Object.assign(entry, { commit: base.upstream, tree: base.tree });
  entry.export.parent = base.parent;
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function folderNamed(config, name) {
  const found = config.folders.find((f) => f.folder === name);
  must(found, `no exported folder '${name}'; known: ${config.folders.map((f) => f.folder).join(', ') || 'none'}`);
  return found;
}
