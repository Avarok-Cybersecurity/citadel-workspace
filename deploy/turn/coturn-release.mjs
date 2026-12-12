#!/usr/bin/env node
/**
 * Whether coturn has a release newer than the one our relays run (server/build-coturn.sh version).
 *
 *   gh api 'repos/coturn/coturn/releases?per_page=100' --jq '[.[] | select(.draft or .prerelease | not) | .tag_name]' \
 *     | node coturn-release.mjs <our version>
 *
 * Exits 0 when none is newer, 1 (with a workflow ::error) when one is, 2 when the list holds no
 * release at all. Only plain X.Y.Z tags (an optional leading "v") are releases: coturn also tags its
 * packaging, and "docker/4.19.2-r0", published as "latest", read as newer than 4.19.2 when tags
 * were compared as text.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RELEASE = /^v?(\d+)\.(\d+)\.(\d+)$/;

function parts(tag) {
  const m = RELEASE.exec(tag);
  return m === null ? null : m.slice(1).map(Number);
}

function compare(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** The highest release among `tags`, without its "v", or null when none is a release. */
export function newestRelease(tags) {
  const releases = tags.map(parts).filter((p) => p !== null).sort(compare);
  return releases.length === 0 ? null : releases[releases.length - 1].join(".");
}

/** The release newer than `ours` among `tags`, or null. */
export function newerRelease(ours, tags) {
  const mine = parts(ours);
  if (mine === null) throw new Error(`"${ours}" is not a release version`);
  const newest = newestRelease(tags);
  return newest !== null && compare(parts(newest), mine) > 0 ? newest : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ours = process.argv[2];
  if (ours === undefined) {
    console.error("usage: coturn-release.mjs <our version>  (the release tags as a JSON array on stdin)");
    process.exit(2);
  }
  const tags = JSON.parse(readFileSync(0, "utf8"));
  if (!Array.isArray(tags) || newestRelease(tags) === null) {
    console.error(`::error::no coturn release among the tags read (${JSON.stringify(tags).slice(0, 200)}): the check cannot tell`);
    process.exit(2);
  }
  const newer = newerRelease(ours, tags);
  if (newer !== null) {
    console.error(`::error::coturn ${newer} is out and the relays run ${ours}: read its notes, then deploy/turn/server/build-coturn.sh`);
    process.exit(1);
  }
  console.log(`coturn ${ours} is the newest release (${newestRelease(tags)})`);
}
