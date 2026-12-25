/**
 * The unattended delete reads production's and staging's names from master's profiles (names.mjs).
 * A create is refused unless this branch's are the same, or it could make what master's tool then
 * refuses to delete. drift.mjs does the same for the tool itself.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PROFILES = ["deploy/profiles/production.toml", "deploy/profiles/staging.toml"];

export function requireMastersProfiles(root = ROOT) {
  const git = (...args) => {
    const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`nothing was made: git ${args[0]}: ${r.stderr.trim()}`);
    return r.stdout;
  };
  git("fetch", "--quiet", "--depth=1", "origin", "master");
  // The files as they are here, committed or not, against the master just fetched.
  const other = PROFILES.filter((path) => git("rev-parse", `FETCH_HEAD:${path}`) !== git("hash-object", "--", path));
  if (other.length) throw new Error(`nothing was made: not the same as on master, whose names the unattended delete goes by: ${other.join(", ")}`);
}
