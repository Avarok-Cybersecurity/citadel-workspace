/**
 * Where the types-bump bot puts the agent submodule pointer. Pure: scripts/agent-pointer-to-release.mjs
 * reads the tags, the releases and the commits, and moves the pointer.
 *
 * The bot follows RELEASED agents only (owner decision, 2026-12-05): the commit the latest released
 * agent-v* tag records for citadel-internal-service, never the agent repository's master head.
 * Following master pulled in agent changes no release contained, so every bump PR failed "The
 * agent's version moves with the agent" -- the agent had changed and nobody had bumped the version,
 * and the bot never bumps versions. "Released" is lib/released-versions.mjs's definition: a tag
 * with a published GitHub release.
 */

const SHA = /^[0-9a-f]{40}$/;

/**
 * @param {{ releasedTag: string|null, tagPointer: string, current: string, head: string,
 *   targetBehindCurrent: boolean }} input
 *   releasedTag: the latest released agent-v* tag; tagPointer: the agent commit it records;
 *   current: the pointer on master; head: the agent repository's master head (reported, not followed);
 *   targetBehindCurrent: tagPointer is a strict ancestor of current
 * @returns {{ move: boolean, to: string, reason: string }}  to: where the pointer ends up
 */
export function agentPointerTarget({ releasedTag, tagPointer, current, head, targetBehindCurrent }) {
  if (!releasedTag) throw new Error('no released agent-v* tag: nothing to follow (the agent master head is never a fallback)');
  for (const [name, sha] of Object.entries({ tagPointer, current, head })) {
    if (!SHA.test(sha ?? '')) throw new Error(`${name} is not a commit: ${JSON.stringify(sha)}`);
  }
  const unreleased = head === tagPointer ? '' : `; agent master ${head.slice(0, 8)} is not released, not followed`;
  if (current === tagPointer) {
    return { move: false, to: current, reason: `already at ${releasedTag} (${tagPointer.slice(0, 8)})${unreleased}` };
  }
  if (targetBehindCurrent) {
    return {
      move: false,
      to: current,
      reason: `pointer ${current.slice(0, 8)} is past ${releasedTag} (${tagPointer.slice(0, 8)}); not moved back${unreleased}`,
    };
  }
  return { move: true, to: tagPointer, reason: `${current.slice(0, 8)} -> ${releasedTag} (${tagPointer.slice(0, 8)})${unreleased}` };
}
