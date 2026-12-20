// What deploy.yml's verify job does with the agent's release once the site is live. Pure: the
// facts come from scripts/agent-release-promote.mjs.
//
//   promote  the release is published but not latest: a prerelease (deploy.yml's release job
//            publishes one, so no installed agent takes it before its site is live; agents read
//            releases/latest, which never serves a prerelease), or a full release not marked latest
//   keep     it is already the latest release (a re-run after the promotion)
//   refuse   there is no published release to promote (none, or a draft)

const TAG = /^agent-v\d+\.\d+\.\d+$/;

/**
 * @param {{ tag: string, release: { draft: boolean, prerelease: boolean } | null,
 *   latest: string | null }} facts
 *   release: the tag's GitHub release, null if none; latest: the tag GitHub serves as
 *   releases/latest, null if there is none.
 */
export function promoteAction({ tag, release, latest }) {
  if (!TAG.test(tag ?? "")) throw new Error(`${JSON.stringify(tag)} is not an agent-vX.Y.Z tag`);
  if (release === undefined) throw new Error(`whether ${tag} has a release was not looked up`);
  if (latest === undefined) throw new Error("the latest release was not looked up");
  if (release === null || release.draft !== false) {
    return { action: "refuse", message: `${tag} has no published release to promote` };
  }
  if (typeof release.prerelease !== "boolean") throw new Error(`whether ${tag} is a prerelease is not known`);
  if (!release.prerelease && latest === tag) return { action: "keep", message: `${tag} is already the latest release` };
  return {
    action: "promote",
    message: `promoted ${tag}${release.prerelease ? " from prerelease" : ""} to latest (was ${latest ?? "none"})`,
  };
}
