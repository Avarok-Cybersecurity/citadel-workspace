/**
 * Which agent commit the latest released agent-v* tag ships, on the real data of 2026-12-05.
 *
 * Agent releases are published from the parent's Deploy run (deploy.yml tags the deployed parent
 * commit; release-agent.yml builds the agent from that commit's citadel-internal-service gitlink),
 * so the release list and the tags are the PARENT repository's. The citadel-agent repository has
 * no releases at all: read from there, nothing is released, and the bot must stop, not fall back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releasedAgentCommit } from './released-agent-commit.mjs';

// Recorded from Avarok-Cybersecurity/citadel-workspace: tag -> the agent commit its parent commit records.
const GITLINKS = {
  'agent-v0.14.0': '1111111111111111111111111111111111111111',
  'agent-v0.15.9': '5e976235eb9b16b6ebcfbbb31f694137ba73d4af',
  'agent-v0.15.10': '4eab21f47d0ba61c41e16d5b5b1c1a322b184e41',
  'agent-v0.15.11': 'd3ec6269b02438874729268d7736d94adbacaf92',
};
const TAGS = Object.keys(GITLINKS);
const published = (tag) => ({ tag_name: tag, draft: false, prerelease: false });
// The parent's releases: agent-v0.14.0 is a tag whose release build failed (no release).
const PARENT_RELEASES = [published('agent-v0.15.11'), published('agent-v0.15.10'), published('agent-v0.15.9')];
const gitlinkAt = (tag) => GITLINKS[tag];
const PARENT = 'Avarok-Cybersecurity/citadel-workspace';

test('agent-v0.15.11 resolves to the agent commit its parent commit ships', () => {
  const r = releasedAgentCommit({ tags: TAGS, releases: PARENT_RELEASES, gitlinkAt, releasesFrom: PARENT });
  assert.deepEqual(r, { tag: 'agent-v0.15.11', commit: 'd3ec6269b02438874729268d7736d94adbacaf92' });
});

test('before 0.15.11 was published, the latest release is 0.15.10', () => {
  const r = releasedAgentCommit({ tags: TAGS, releases: PARENT_RELEASES.slice(1), gitlinkAt, releasesFrom: PARENT });
  assert.deepEqual(r, { tag: 'agent-v0.15.10', commit: '4eab21f47d0ba61c41e16d5b5b1c1a322b184e41' });
});

test('a draft or prerelease does not count as released', () => {
  const releases = [{ ...published('agent-v0.15.11'), draft: true }, { ...published('agent-v0.15.10'), prerelease: true }, published('agent-v0.15.9')];
  assert.equal(releasedAgentCommit({ tags: TAGS, releases, gitlinkAt, releasesFrom: PARENT }).tag, 'agent-v0.15.9');
});

test('releases read from a repository holding none of the tags stop the bot, naming it', () => {
  assert.throws(
    () => releasedAgentCommit({ tags: TAGS, releases: [], gitlinkAt, releasesFrom: 'Avarok-Cybersecurity/citadel-agent' }),
    /Avarok-Cybersecurity\/citadel-agent has no published release of any of 4 agent-v\* tags/,
  );
});

test('a tag whose commit records no agent commit is an error, never a guess', () => {
  assert.throws(
    () => releasedAgentCommit({ tags: TAGS, releases: PARENT_RELEASES, gitlinkAt: () => '', releasesFrom: PARENT }),
    /agent-v0.15.11 records no citadel-internal-service commit/,
  );
});
