// wt-edge-release.json is what setup.sh downloads: `gh release download <tag> --pattern <asset>`.
// A pin naming a file the release workflow never publishes matches nothing, and the rollout
// stops on the operator's machine; a version unlike the crate's names a tag no release has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const pin = JSON.parse(read("../wt-edge-release.json"));
const workflow = read("../../../.github/workflows/wt-edge-release.yml");
const crate = read("../../wt-edge/Cargo.toml");

test("the pinned asset is the file the release workflow publishes", () => {
  const published = workflow.match(/gh release create "\$TAG" dist\/(\S+) /);
  assert.ok(published, "wt-edge-release.yml no longer publishes with `gh release create \"$TAG\" dist/<file>`");
  assert.equal(pin.asset, published[1]);
});

test("the pinned version and tag are the crate's", () => {
  const version = crate.match(/^version = "([^"]+)"/m)?.[1];
  assert.ok(version, "deploy/wt-edge/Cargo.toml has no version");
  assert.equal(pin.version, version);
  assert.equal(pin.tag, `wt-edge-v${version}`);
});
