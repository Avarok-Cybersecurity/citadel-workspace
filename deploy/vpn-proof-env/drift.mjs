/**
 * The unattended delete runs master's copy of this tool; a create runs feat/vpn's. A create is
 * refused unless every file master has is the same here, so what is made is what master can remove.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PATHS = ["deploy/vpn-proof-env", "deploy/adapters/cloudflare/vpn-proof.mjs", ".github/workflows/vpn-proof-env.yml"];

/** The files of `master` that `here` lacks or has otherwise; both are `git ls-tree -r` output. Pure. */
export function drifted(master, here) {
  const lines = (tree) => tree.split("\n").filter(Boolean);
  if (lines(master).length === 0) throw new Error("master does not hold this tool, so nothing would delete the environment unattended");
  const mine = new Set(lines(here));
  return lines(master).filter((l) => !mine.has(l)).map((l) => l.split("\t")[1]);
}

export function requireMastersTool(root = ROOT) {
  const git = (...args) => {
    const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim()}`);
    return r.stdout;
  };
  git("fetch", "--quiet", "--depth=1", "origin", "master");
  const tree = (rev) => git("ls-tree", "-r", rev, "--", ...PATHS);
  const other = [...drifted(tree("FETCH_HEAD"), tree("HEAD")), ...git("diff", "--name-only", "HEAD", "--", ...PATHS).split("\n").filter(Boolean)];
  if (other.length) throw new Error(`nothing was made: not the same as on master, which deletes unattended: ${other.join(", ")}`);
}
