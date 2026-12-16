/**
 * One workflow of an exported folder, rewritten to run in this repository. Pure, and by lines: the
 * gates read workflows without a YAML library, and the comments in them are worth keeping.
 *
 * The folder's jobs run as written, because each checkout is followed by the step that makes the
 * folder the whole workspace (scripts/ci/workspace-is-folder.sh), and in a job that pulls from Docker
 * Hub by the login before it (scripts/lib/docker-hub-login.mjs). What differs is listed here and in
 * scripts/folded-workflows.json, and nothing else: the trigger (validate.yml calls it), the
 * concurrency group (the caller's), Linux runners by release, and caches saved from master only.
 */
import { LOGIN_ACTION, pullsText } from './docker-hub-login.mjs';

const indentOf = (line) => /^ */.exec(line)[0].length;
const blank = (line) => line.trim() === '';

/** The index after the block that starts at `at`: its lines are blank, or indented deeper. */
function blockEnd(lines, at) {
  let end = at + 1;
  while (end < lines.length && (blank(lines[end]) || indentOf(lines[end]) > indentOf(lines[at]))) end += 1;
  while (end > at + 1 && blank(lines[end - 1])) end -= 1;
  return end;
}

/** Removes a top-level key with its block and the comment lines directly above it. */
function withoutTopLevel(lines, key) {
  const at = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (at === -1) return lines;
  let start = at;
  while (start > 0 && lines[start - 1].startsWith('#')) start -= 1;
  let end = blockEnd(lines, at);
  while (end < lines.length && blank(lines[end])) end += 1;
  return [...lines.slice(0, start), ...lines.slice(end)];
}

/** Removes the step that has the line `text`, with the comment lines directly above it. */
function withoutStep(lines, text) {
  const hits = lines.flatMap((line, i) => (line.trim().replace(/^- /, '') === text ? [i] : []));
  if (hits.length !== 1) throw new Error(`${hits.length} steps have the line '${text}', expected 1`);
  let start = hits[0];
  while (!/^ *- /.test(lines[start])) start -= 1;
  const end = blockEnd(lines, start);
  while (lines[start - 1].trim().startsWith('#')) start -= 1;
  return [...lines.slice(0, start), ...lines.slice(end)];
}

const JOB = /^ {2}[A-Za-z0-9_-]+:\s*$/;

/** Whether the job around line `at` pulls from Docker Hub (scripts/lib/docker-hub-login.mjs). */
function jobPulls(lines, at) {
  let start = at;
  while (start > 0 && !JOB.test(lines[start])) start -= 1;
  let end = at + 1;
  while (end < lines.length && !JOB.test(lines[end]) && !/^\S/.test(lines[end])) end += 1;
  return lines.slice(start, end).some(pullsText);
}

/** The login a pulling job runs first: the runner image's own Docker Hub credential is refused. */
const dockerHubLogin = (pad) => [
  `${pad}- uses: ${LOGIN_ACTION}`,
  `${pad}  with:`,
  `${pad}    as: our-account`,
  `${pad}    username: \${{ secrets.DOCKERHUB_USERNAME }}`,
  `${pad}    token: \${{ secrets.DOCKERHUB_TOKEN }}`,
];

/** Adds the steps that follow every checkout. A full-history checkout is one whose checks read a base. */
function withFolderAsWorkspace(lines, folder) {
  const out = [];
  let checkouts = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const step = /^( *)- uses: actions\/checkout@/.exec(lines[i]);
    if (!step) { out.push(lines[i]); continue; }
    checkouts += 1;
    const end = blockEnd(lines, i);
    const block = lines.slice(i, end);
    const readsBase = block.some((line) => /^ *fetch-depth: 0\b/.test(line));
    const pad = step[1];
    out.push(...block, `${pad}- uses: ./.github/actions/no-nested-repos`);
    // Before the folder becomes the workspace: the action is this repository's, not the folder's.
    if (jobPulls(lines, i)) out.push(...dockerHubLogin(pad));
    out.push(`${pad}- name: The workspace is ${folder}/ alone`, `${pad}  shell: bash`);
    if (readsBase) out.push(`${pad}  env:`, `${pad}    BASE_BRANCH: \${{ github.base_ref || 'master' }}`);
    out.push(`${pad}  run: bash -c "$(cat scripts/ci/workspace-is-folder.sh)" _ ${folder}${readsBase ? ' "$BASE_BRANCH"' : ''}`);
    i = end - 1;
  }
  if (checkouts === 0 && !lines.some((line) => /^ {4}uses: /.test(line))) throw new Error('no checkout step found');
  return out;
}

/** A cache is saved from master only: one saved by a pull request or the queue is read by no other branch. */
function withCachesSavedFromMaster(lines) {
  return lines.flatMap((line, i) => {
    const step = /^( *)- uses: Swatinem\/rust-cache@/.exec(line);
    if (!step) return [line];
    if (blockEnd(lines, i) !== i + 1) throw new Error(`a rust-cache step with inputs of its own: give it save-if in the folder's workflow ('${line.trim()}')`);
    return [line, `${step[1]}  with:`, `${step[1]}    save-if: \${{ github.ref == 'refs/heads/master' }}`];
  });
}

/**
 * @param {string} text the folder's workflow
 * @param {{ folder: string, from: string, name: string, edits: { find: string, replace: string, why: string }[],
 *   dropSteps: { step: string, why: string }[] }} how its entry in scripts/folded-workflows.json
 */
export function foldedWorkflow(text, { folder, from, name, edits, dropSteps }) {
  let body = text;
  for (const { find, replace, why } of edits) {
    if (!why) throw new Error(`${folder}/${from}: the edit of '${find.trim()}' gives no reason`);
    const hits = body.split(find).length - 1;
    if (hits !== 1) throw new Error(`${folder}/${from}: '${find.trim()}' is there ${hits} times, expected 1`);
    body = body.replace(find, () => replace);
  }
  let lines = body.replace(/\n$/, '').split('\n');
  for (const { step, why } of dropSteps) {
    if (!why) throw new Error(`${folder}/${from}: dropping '${step}' gives no reason`);
    lines = withoutStep(lines, step);
  }
  for (const key of ['name', 'on', 'concurrency']) lines = withoutTopLevel(lines, key);
  lines = withCachesSavedFromMaster(withFolderAsWorkspace(lines, folder)).map((line) => (/^\s*#/.test(line) ? line : line.replace(/\bubuntu-latest\b/g, 'ubuntu-24.04')));
  while (blank(lines[0])) lines.shift();
  const permissions = lines.some((line) => line.startsWith('permissions:')) ? [] : ['permissions:', '  contents: read', ''];
  return [
    `# Generated by scripts/build-folded-workflows.mjs from ${folder}/.github/workflows/${from}: edit that,`,
    '# then run it. What differs, and why, is in scripts/folded-workflows.json.',
    `name: ${name}`, '',
    'on:', '  workflow_call:',
    ...(lines.some((line) => line.trim() === `- uses: ${LOGIN_ACTION}`)
      ? ['    # Docker Hub as our account (.github/actions/docker-hub-login); validate.yml passes both.', '    secrets:', '      DOCKERHUB_USERNAME:', '        required: false', '      DOCKERHUB_TOKEN:', '        required: false']
      : []),
    '',
    ...permissions,
    ...lines, '',
  ].join('\n');
}

/** The folder's workflows that are neither generated nor listed as upstream's, and the entries that name none. */
export function unaccounted(present, { generated, upstream }) {
  const named = [...generated.map((g) => g.from), ...Object.keys(upstream)];
  return {
    unlisted: present.filter((file) => !named.includes(file)),
    gone: named.filter((file) => !present.includes(file)),
    twice: named.filter((file, i) => named.indexOf(file) !== i),
  };
}
