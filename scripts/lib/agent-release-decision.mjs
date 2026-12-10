// Whether the agent people download matches the agent this commit builds. Pure: every input is
// passed in, so the table below is the whole rule (see agent-release-state.mjs for the I/O).
//
//   released       the latest release is this version and nothing it is built from changed
//   needs-release  this version has no release yet; deploying must publish it first
//   needs-bump     the agent changed since its release but still claims that release's version,
//                  or (a PR) changed since its own version's unreleased tag, whose release will
//                  be built from the tagged commit and so would not carry the change
//
// A site deployed ahead of its agent is what let the download sit at v0.7.0 while the site ran two
// days of agent fixes: every check passed on a locally built agent nobody could download.

/** "1.2.3" -> [1, 2, 3]; anything else throws, so a malformed version fails the deploy loudly. */
export function parseVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`not a MAJOR.MINOR.PATCH version: ${JSON.stringify(version)}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * @param {{ version: string, latestReleased: string | null, changedSinceLatest: boolean,
 *   changedSinceUnreleasedTag: boolean | null }} input
 *   version: the crate's version; latestReleased: the newest PUBLISHED release's version (see
 *   released-versions.mjs), null if none;
 *   changedSinceLatest: whether any agent input differs between that tag and this commit;
 *   changedSinceUnreleasedTag: for a PR, whether any agent input differs between this commit and
 *   agent-v<version> when that tag exists unreleased; null when there is no such tag, and for a
 *   deploy, which moves an unreleased tag to the commit it deploys (agent-release-tag.mjs).
 *   #377 passed as needs-release while agent-v0.15.13 sat at 8f6f76ec with its release in flight;
 *   that release, built from 8f6f76ec, shipped without #377's change to the updater.
 */
export function decide({ version, latestReleased, changedSinceLatest, changedSinceUnreleasedTag }) {
  if (![true, false, null].includes(changedSinceUnreleasedTag)) {
    throw new Error("changedSinceUnreleasedTag must be true, false or null (no unreleased tag, or a deploy)");
  }
  const missedByTag = changedSinceUnreleasedTag === true && {
    state: "needs-bump",
    reason: `the agent changed since agent-v${version} was tagged, and that tag's release is built from the tagged commit, so it would not carry this change: bump citadel-workspace-internal-service/Cargo.toml`,
  };
  if (latestReleased === null) return missedByTag || { state: "needs-release", reason: `no agent has been released; ${version} will be the first` };
  const order = compareVersions(version, latestReleased);
  if (order < 0) throw new Error(`the agent's version ${version} is older than the released ${latestReleased}`);
  if (order > 0) return missedByTag || { state: "needs-release", reason: `${version} is newer than the released ${latestReleased}` };
  return changedSinceLatest
    ? { state: "needs-bump", reason: `the agent changed since agent-v${version} was released, but its version is still ${version}: bump citadel-workspace-internal-service/Cargo.toml` }
    : { state: "released", reason: `agent-v${version} is released and nothing it is built from has changed` };
}
