#!/usr/bin/env node
// deploy.yml's verify job, first step: once the site is deployed, make the agent's release the
// latest. The release job publishes it as a prerelease, which installed agents never take
// (citadel-internal-service/citadel-internal-service/src/updater/release.rs reads releases/latest
// and skips prereleases), so no agent updates before the site that speaks its types is live.
// lib/promote-action.mjs decides promote / keep / refuse.
//
//   TAG=agent-v0.15.33 GH_TOKEN=... GITHUB_REPOSITORY=owner/name node scripts/agent-release-promote.mjs
//
// All three are required. The token needs contents: write.
import { env, gh, read } from "./lib/release-api.mjs";
import { promoteAction } from "./lib/promote-action.mjs";

let decision;
try {
  const repo = env("GITHUB_REPOSITORY");
  env("GH_TOKEN");
  const tag = env("TAG");
  const release = read(`repos/${repo}/releases/tags/${tag}`);
  const latest = read(`repos/${repo}/releases/latest`);
  decision = promoteAction({ tag, release, latest: latest === null ? null : latest.tag_name });
  if (decision.action === "promote") {
    gh(["-X", "PATCH", `repos/${repo}/releases/${release.id}`, "-F", "prerelease=false", "-f", "make_latest=true"]);
  }
} catch (error) {
  console.error(`::error::the agent release could not be promoted: ${error.message}`);
  process.exit(1);
}
if (decision.action === "refuse") {
  console.error(`::error::${decision.message}`);
  process.exit(1);
}
console.log(decision.message);
