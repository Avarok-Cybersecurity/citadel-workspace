/**
 * With master's merge queue on, `gh pr merge --auto` adds a pull request to the queue, and the CLI
 * refuses `--delete-branch` (or `-d`) beside it: "Cannot use `-d` or `--delete-branch` when merge
 * queue enabled". A bot workflow that asks for both opens its PR and never queues it; for
 * renew-agent-tls.yml that is a certificate renewal that silently never lands
 * (wt-edge-certs.yml failed this way on 2026-12-20).
 *
 * Read as text with comment lines removed, and with `\` continuations joined, so a flag on the
 * next line is still seen and a flag named in prose is not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOWS = join(ROOT, '.github', 'workflows');

/** Every `gh pr merge` command in `text`, one string each. */
export function mergeCommands(text) {
  const joined = text
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
    .replace(/\\\n\s*/g, ' ');
  return [...joined.matchAll(/gh pr merge\b[^\n|;&]*/g)].map((m) => m[0]);
}

/** Whether `command` asks the merge queue to queue it and also to delete its branch. */
export function refusedByTheQueue(command) {
  const words = command.split(/\s+/);
  return words.includes('--auto') && words.some((w) => w === '--delete-branch' || w === '-d' || /^-[a-z]*d[a-z]*$/.test(w));
}

const workflows = readdirSync(WORKFLOWS)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => ({ file: f, commands: mergeCommands(readFileSync(join(WORKFLOWS, f), 'utf8')) }));

test('no workflow asks the merge queue to auto-merge and delete the branch', () => {
  const refused = workflows.flatMap(({ file, commands }) => commands.filter(refusedByTheQueue).map((c) => `${file}: ${c}`));
  assert.deepEqual(refused, []);
});

test('the bots that land certificates still auto-merge (the scan above sees them)', () => {
  for (const file of ['renew-agent-tls.yml', 'wt-edge-certs.yml']) {
    const commands = workflows.find((w) => w.file === file)?.commands ?? [];
    assert.ok(commands.some((c) => c.split(/\s+/).includes('--auto')), `${file} has no \`gh pr merge --auto\``);
  }
});

test('negative control: the refused combinations are caught, across a continuation too', () => {
  const caught = (text) => mergeCommands(text).some(refusedByTheQueue);
  assert.equal(caught('gh pr merge bot/x --squash --auto --delete-branch'), true);
  assert.equal(caught('gh pr merge bot/x --squash --auto -d'), true);
  assert.equal(caught('gh pr merge bot/x --auto -sd'), true);
  assert.equal(caught('gh pr merge bot/x --squash --auto --delete-branch \\\n  || exit 1'), true);
  assert.equal(caught('gh pr merge bot/x --squash \\\n    --auto \\\n    --delete-branch'), true);
  assert.equal(caught('gh pr merge bot/x --squash --auto'), false);
  assert.equal(caught('# gh pr merge bot/x --auto --delete-branch'), false);
  assert.equal(caught('gh pr merge 5 --squash --delete-branch'), false);
});
