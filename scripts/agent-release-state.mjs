#!/usr/bin/env node
// Is the downloadable agent in step with this commit? Prints the decision (see
// lib/agent-release-decision.mjs) and, on GitHub Actions, writes state/version/tag outputs.
//
//   node scripts/agent-release-state.mjs            report only
//   node scripts/agent-release-state.mjs --pr       fail on needs-bump (a PR must bump the version);
//                                                   also judged against its version's unreleased tag
//   node scripts/agent-release-state.mjs --inputs   print AGENT_INPUTS as JSON; asks nothing
//
// Needs the agent-v* tags (CI checks out with fetch-depth 0, tags included) and the published
// releases, read with `gh api`: GH_TOKEN and GITHUB_REPOSITORY are required. CI passes the run's;
// the pre-push tier runs it behind scripts/with-github-sign-in.mjs, which takes them from `gh`.
// "Released" is a tag WITH a published release (lib/released-versions.mjs says why a tag is not).
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { IN_NO_AGENT } from "./lib/in-no-agent.mjs";
import { posix } from "node:path";
import { decide } from "./lib/agent-release-decision.mjs";
import { releasedVersions } from "./lib/released-versions.mjs";
import { publishedReleases } from "./lib/published-releases.mjs";
import { lockClosure } from "./lib/lock-closure.mjs";
import { listedPaths } from "./lib/source-trees.mjs";

const MANIFEST = "citadel-workspace-internal-service/Cargo.toml";

// Everything the released agent is built from (.github/workflows/release-agent.yml and the actions
// it runs), less what no agent reads (lib/in-no-agent.mjs). A change to any of these is a change to
// what people download. Named here: the hooks run this check on a change to a path it names.
export const AGENT_INPUTS = [
  "citadel-workspace-internal-service",
  // The repository's root crates it compiles. check-wasm-source-lists-are-complete.mjs holds this
  // list to `cargo tree` for the native agent, so a crate it gains cannot go unnamed here.
  "citadel-workspace-types",
  "citadel-support-signature",
  // The agent's source, ILM inside it, and the citadel-protocol/ crates it compiles.
  ...listedPaths("scripts/agent-source-trees.txt").map((path) => posix.join("citadel-internal-service", path)),
  "Cargo.toml",
  "apps/macos-agent",
  "packaging",
  "scripts/build-macos-agent-app.sh",
  // The compile itself: the remapped source paths and the macOS version the binary declares.
  "scripts/build-agent-unix.sh",
  "scripts/build-vpn-helper.sh",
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

// The list alone, for check-wasm-source-lists-are-complete.mjs: before any git or GitHub call.
if (process.argv.includes("--inputs")) {
  console.log(JSON.stringify(AGENT_INPUTS));
  process.exit(0);
}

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
const { latestTag, latestReleased, orphans, prereleases } = releasedVersions(tags, releases);
function changedSince(tag) {
  try {
    execFileSync("git", ["diff", "--quiet", tag, "HEAD", "--", ...AGENT_INPUTS, ...IN_NO_AGENT]);
    return lockChanged(tag);
  } catch (err) {
    if (err.status !== 1) throw err; // 1 = differences; anything else is a real failure
    return true;
  }
}
const changedSinceLatest = latestTag ? changedSince(latestTag) : true;
const isPr = process.argv.includes("--pr");
const versionTag = `agent-v${version}`;
// A deploy moves an unreleased tag to its own commit, so only a PR asks (decide() says why);
// a deploy asks too when that tag has a prerelease, which is promoted, never moved or rebuilt.
const prereleased = prereleases.includes(versionTag);
const changedSinceUnreleasedTag =
  (isPr || prereleased) && tags.includes(versionTag) && latestReleased !== version ? changedSince(versionTag) : null;

const d = decide({ version, latestReleased, changedSinceLatest, changedSinceUnreleasedTag, prereleased });
console.log(`agent: crate ${version}, latest release ${latestTag ?? "(none)"}, inputs changed since it: ${changedSinceLatest} (examined ${AGENT_INPUTS.length} paths)`);
console.log(`agent: ${d.state} -- ${d.reason}`);
console.log(`agent: ${tags.length} agent-v* tags, ${releases.length} releases; tags with no published release: ${orphans.join(", ") || "none"}; unpromoted prereleases: ${prereleases.join(", ") || "none"}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `state=${d.state}\nversion=${version}\ntag=agent-v${version}\n`);
}
if (isPr && d.state === "needs-bump") {
  console.error(`::error::${d.reason}`);
  process.exit(1);
}
