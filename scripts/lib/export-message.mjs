/**
 * The commit message an export carries in the public repository: each parent commit that touched
 * the folder, linked. Pure. A subject that could carry something private is left out whole and
 * its commit still named, so nothing is lost and nothing is guessed at.
 */
import { scan } from './tracking-ids.mjs';

const ADDRESS = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const HOME = /(\/Users\/|\/home\/|[A-Z]:\\Users\\)/;

/** `subject` as the upstream repository may show it, or null when it must not. */
export function publicSubject(subject, parentRepo) {
  if (scan(subject).length > 0 || ADDRESS.test(subject) || HOME.test(subject)) return null;
  return subject
    .replace(/(^|[\s(])#(\d+)\b/g, `$1${parentRepo}#$2`)
    .replace(/(^|[\s(])(@[A-Za-z0-9][\w./-]*)/g, '$1`$2`');
}

/** `git log --format=%H%x00%s%x1e` as [{ sha, subject }]. */
export function parseCommits(log) {
  return log.split('\x1e').map((r) => r.replace(/^\n/, '')).filter((r) => r !== '').map((record) => {
    const m = /^([0-9a-f]{40})\0([\s\S]*)$/.exec(record);
    if (!m) throw new Error(`unreadable commit record: ${JSON.stringify(record.slice(0, 80))}`);
    return { sha: m[1], subject: m[2] };
  });
}

/** `from` is null for the first export, which starts at the fold.
 * @param {{ parentRepo: string, folder: string, from: string|null, to: string, commits: { sha: string, subject: string }[] }} input */
export function exportMessage({ parentRepo, folder, from, to, commits }) {
  if (commits.length === 0) throw new Error(`no commit touched ${folder}/ since ${from ?? 'it was folded in'}, up to ${to}`);
  const short = (sha) => sha.slice(0, 12);
  const lines = commits.map(({ sha, subject }) => {
    const link = `${parentRepo}@${short(sha)}`;
    const shown = publicSubject(subject, parentRepo);
    return shown === null ? `- ${link}` : `- ${shown} (${link})`;
  });
  return [
    `Update from ${parentRepo} ${short(to)}`, '',
    `This repository is developed in https://github.com/${parentRepo}, under ${folder}/.`,
    `This commit brings it to ${short(to)} from ${from === null ? 'the commit before this one' : short(from)}. The changes, oldest first:`, '',
    ...lines, '',
  ].join('\n');
}
