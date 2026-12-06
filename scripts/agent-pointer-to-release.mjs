#!/usr/bin/env node
/**
 * Moves the citadel-internal-service pointer to the agent commit the latest RELEASED agent-v* tag
 * records, and never to the agent repository's master head (lib/agent-pointer-target.mjs says why).
 * The types-bump workflow runs it on a checkout of master; on GitHub Actions it writes
 * `moved=true|false` to GITHUB_OUTPUT.
 *
 * Needs the agent-v* tags (fetch-depth 0) and the published releases (GH_TOKEN, GITHUB_REPOSITORY,
 * read by lib/published-releases.mjs), so it runs in CI.
 *
 * Usage: node scripts/agent-pointer-to-release.mjs
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentPointerTarget } from './lib/agent-pointer-target.mjs';
import { publishedReleases } from './lib/published-releases.mjs';
import { releasedAgentCommit } from './lib/released-agent-commit.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'citadel-internal-service';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const agentDir = join(ROOT, AGENT);

const tags = git(ROOT, 'tag', '-l', 'agent-v*').split('\n').filter(Boolean);
// Releases are this (the parent) repository's: Deploy publishes them (lib/released-agent-commit.mjs).
const { tag: latestTag, commit: tagPointer } = releasedAgentCommit({
  tags, releases: publishedReleases(), releasesFrom: process.env.GITHUB_REPOSITORY,
  // The agent commit the tagged parent commit records: the gitlink, read from the tag's tree.
  gitlinkAt: (tag) => git(ROOT, 'rev-parse', `${tag}^{commit}:${AGENT}`),
});
const current = git(ROOT, 'rev-parse', `HEAD:${AGENT}`);

git(agentDir, 'fetch', '--quiet', 'origin', 'master');
const head = git(agentDir, 'rev-parse', 'FETCH_HEAD');
git(agentDir, 'fetch', '--quiet', 'origin', tagPointer);

// --is-ancestor: 0 yes, 1 no, anything else is a real failure. Equal commits are handled first.
let targetBehindCurrent = false;
if (tagPointer !== current) {
  const r = spawnSync('git', ['merge-base', '--is-ancestor', tagPointer, current], { cwd: agentDir });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git merge-base --is-ancestor failed: ${r.stderr}`);
  targetBehindCurrent = r.status === 0;
}

const d = agentPointerTarget({ releasedTag: latestTag, tagPointer, current, head, targetBehindCurrent });
console.log(`agent pointer: ${d.reason}`);
if (d.move) {
  git(agentDir, 'checkout', '--quiet', '--detach', d.to);
  git(agentDir, 'submodule', 'update', '--init', '--recursive');
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `moved=${d.move}\ntag=${latestTag}\n`);
