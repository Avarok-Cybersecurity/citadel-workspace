#!/usr/bin/env node
// Is the downloadable agent in step with this commit? Prints the decision (see
// lib/agent-release-decision.mjs) and, on GitHub Actions, writes state/version/tag outputs.
//
//   node scripts/agent-release-state.mjs            report only
//   node scripts/agent-release-state.mjs --pr       fail on needs-bump (a PR must bump the version)
//
// Needs the agent-v* tags (CI checks out with fetch-depth 0, tags included) and the published
// releases, read with `gh api`: GH_TOKEN and GITHUB_REPOSITORY are required. CI passes the run's;
// the pre-push tier runs it behind scripts/with-github-sign-in.mjs, which takes them from `gh`.
// "Released" is a tag WITH a published release (lib/released-versions.mjs says why a tag is not).
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { decide } from "./lib/agent-release-decision.mjs";
import { releasedVersions } from "./lib/released-versions.mjs";
import { lockClosure } from "./lib/lock-closure.mjs";

const MANIFEST = "citadel-workspace-internal-service/Cargo.toml";

// Everything the released agent is built from (.github/workflows/release-agent.yml and the actions
// it runs). A change to any of these is a change to what people download.
export const AGENT_INPUTS = [
  "citadel-workspace-internal-service",
  "citadel-internal-service", // the submodule: its pointer is the agent's source
  "Cargo.toml",
  "apps/macos-agent",
  "packaging",
  "scripts/build-macos-agent-app.sh",
  // The compile itself: the remapped source paths and the macOS version the binary declares.
  "scripts/build-agent-unix.sh",
  "scripts/build-agent-windows.ps1",
  "scripts/remap-path-env.mjs",
  "scripts/lib/remap-paths.mjs",
  "scripts/macos-deployment-target-env.mjs",
  "scripts/lib/macos-deployment-target.mjs",
  "scripts/package-linux-agent.sh",
  "scripts/release-version.sh",
  "scripts/lib/assert-agent-version.sh",
  ".github/workflows/release-agent.yml",
  ".github/actions/build-agent",
  ".github/actions/agent-certificate",
  ".github/actions/macos-agent-app",
  ".github/actions/macos-agent-dmg",
  ".github/actions/linux-agent-packages",
  ".github/actions/windows-agent-msi",
  ".github/actions/publish-agent-release",
  ".github/actions/release-sign-tool",
  ".github/actions/sign-agent-release",
  "tools/release-sign",
];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function crateVersion() {
  const toml = readFileSync(MANIFEST, "utf8");
  const pkg = /^\[package\]([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(toml);
  const m = pkg && /^version\s*=\s*"([^"]+)"/m.exec(pkg[1]);
  if (!m) throw new Error(`${MANIFEST} has no [package] version`);
  return m[1];
}

// Cargo.lock is compared by the agent's slice of it, not as a whole file: a dependency added to
// the workspace server read as an agent change and demanded a release identical to the last.
const AGENT_PACKAGE = "citadel-workspace-internal-service";
function lockChanged(tag) {
  const closure = (rev) => lockClosure(git("show", `${rev}:Cargo.lock`), AGENT_PACKAGE).join("\n");
  return closure(tag) !== closure("HEAD");
}

function publishedReleases() {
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

const version = crateVersion();
const tags = git("tag", "-l", "agent-v*").split("\n").filter(Boolean);
// A clone's tags can lag origin's (CI fetches them all; a laptop fetches when it fetches). A missing
// latest tag would judge HEAD against an older release and pass an agent changed under the newest.
const remoteTags = git("ls-remote", "--tags", "--refs", "origin", "refs/tags/agent-v*")
  .split("\n").filter(Boolean).map((line) => line.split("refs/tags/")[1]);
const missingTags = remoteTags.filter((tag) => !tags.includes(tag));
if (missingTags.length > 0) {
  throw new Error(`origin has agent tags this clone lacks (${missingTags.join(", ")}): git fetch --tags origin, then run again`);
}
const releases = publishedReleases();
const { latestTag, latestReleased, orphans } = releasedVersions(tags, releases);
let changedSinceLatest = true;
if (latestTag) {
  try {
    execFileSync("git", ["diff", "--quiet", latestTag, "HEAD", "--", ...AGENT_INPUTS]);
    changedSinceLatest = lockChanged(latestTag);
  } catch (err) {
    if (err.status !== 1) throw err; // 1 = differences; anything else is a real failure
  }
}

const d = decide({ version, latestReleased, changedSinceLatest });
console.log(`agent: crate ${version}, latest release ${latestTag ?? "(none)"}, inputs changed since it: ${changedSinceLatest} (examined ${AGENT_INPUTS.length} paths)`);
console.log(`agent: ${d.state} -- ${d.reason}`);
console.log(`agent: ${tags.length} agent-v* tags, ${releases.length} releases; tags with no published release: ${orphans.join(", ") || "none"}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `state=${d.state}\nversion=${version}\ntag=agent-v${version}\n`);
}
if (process.argv.includes("--pr") && d.state === "needs-bump") {
  console.error(`::error::${d.reason}`);
  process.exit(1);
}
