// This repository's GitHub releases, read with `gh api`. GH_TOKEN and GITHUB_REPOSITORY are
// required, so callers run in CI only. lib/released-versions.mjs decides which of them count.
import { execFileSync } from "node:child_process";

/** @returns {{ tag_name: string, draft: boolean, prerelease: boolean }[]} */
export function publishedReleases() {
  for (const name of ["GH_TOKEN", "GITHUB_REPOSITORY"]) {
    if (!process.env[name]) throw new Error(`${name} is not set: the published releases decide what is released, and only the API knows them`);
  }
  const lines = execFileSync(
    "gh",
    ["api", "--paginate", `repos/${process.env.GITHUB_REPOSITORY}/releases?per_page=100`, "--jq", ".[] | {tag_name, draft, prerelease}"],
    { encoding: "utf8", timeout: 60_000 },
  );
  return lines.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}
