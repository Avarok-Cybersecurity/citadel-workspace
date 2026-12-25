// vpn-proof-release.json is what setup.sh downloads: `gh release download <tag> --pattern <asset>`.
// A pin naming a file the workflow never publishes matches nothing; a build without `vpn` has no
// VPN code; one with self-update could replace itself on a relay.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const pin = JSON.parse(readFileSync(new URL("../vpn-proof-release.json", import.meta.url), "utf8"));
const workflow = readFileSync(new URL("../../../.github/workflows/vpn-proof-release.yml", import.meta.url), "utf8");

test("every pinned asset is a file the workflow publishes and attests", () => {
  const published = workflow.slice(workflow.indexOf('gh release create "$tag"'));
  for (const asset of [pin.asset, pin.bench_asset, pin.helper_asset]) {
    assert.ok(published.includes(`dist/${asset} dist/${asset}.sha256`), asset);
    assert.ok(workflow.includes(`dist/${asset}\n`), `${asset} is attested`);
  }
});

test("the build has the vpn feature and never self-update; the workflow reads the features from the pin", () => {
  assert.deepEqual(pin.features.split(",").sort(), ["vendored", "vpn"]);
  assert.match(workflow, /--features "\$\(jq -r \.features deploy\/turn\/vpn-proof-release\.json\)"/);
  assert.match(workflow, /vpn-build-flag\.mjs scan --native --built-with/);
});

test("nothing is pinned until CI has released it, and an unpinned record is the explicit word", () => {
  for (const field of ["sha256", "bench_sha256", "helper_sha256"]) assert.ok(pin[field] === "unpinned" || /^[0-9a-f]{64}$/.test(pin[field]), field);
  if (pin.sha256 !== "unpinned") assert.match(pin.tag, /^vpn-proof-agent-[0-9a-f]{12}$/);
});
