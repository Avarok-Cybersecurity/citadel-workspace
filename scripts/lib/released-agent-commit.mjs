/**
 * The agent commit the latest RELEASED agent-v* tag ships. Pure: scripts/agent-pointer-to-release.mjs
 * reads the tags, the releases and the gitlinks.
 *
 * Agent releases are published from this (the parent) repository's Deploy run: deploy.yml tags the
 * deployed parent commit agent-vX.Y.Z and release-agent.yml builds the agent from that commit's
 * citadel-internal-service gitlink. So a tag ships the agent commit its parent commit records, and
 * "released" (lib/released-versions.mjs) is read from the parent's releases. The citadel-agent
 * repository publishes none; a release list read from it holds none of the tags, and that stops
 * the bot rather than reading as "nothing released yet".
 */
import { releasedVersions } from './released-versions.mjs';

const SHA = /^[0-9a-f]{40}$/;

/**
 * @param {{ tags: string[], releases: { tag_name: string, draft: boolean, prerelease: boolean }[],
 *   gitlinkAt: (tag: string) => string, releasesFrom: string }} input
 *   gitlinkAt: the citadel-internal-service commit the tagged parent commit records ('' if none);
 *   releasesFrom: the repository the releases were read from, for the error
 * @returns {{ tag: string, commit: string }}
 */
export function releasedAgentCommit({ tags, releases, gitlinkAt, releasesFrom }) {
  const { latestTag } = releasedVersions(tags, releases);
  const agentTags = tags.filter((t) => t.startsWith('agent-v')).length;
  if (latestTag === null) {
    throw new Error(`${releasesFrom} has no published release of any of ${agentTags} agent-v* tags: agent releases are the parent repository's (deploy.yml); the agent master head is never a fallback`);
  }
  const commit = gitlinkAt(latestTag);
  if (!SHA.test(commit ?? '')) throw new Error(`${latestTag} records no citadel-internal-service commit: ${JSON.stringify(commit)}`);
  return { tag: latestTag, commit };
}
