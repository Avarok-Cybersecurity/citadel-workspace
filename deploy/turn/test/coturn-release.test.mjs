/**
 * Whether coturn has a release newer than the one our relays run (coturn-release.mjs), as the
 * daily TURN check asks. Releases are compared as versions: on 2026-12-12 coturn's "latest" was
 * the packaging tag docker/4.19.2-r0, which a literal comparison read as newer than 4.19.2
 * (run 49035835620).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newerRelease, newestRelease } from "../coturn-release.mjs";

const CLI = fileURLToPath(new URL("../coturn-release.mjs", import.meta.url));

/** The CLI as the workflow runs it: the tag list on stdin, our version as the argument. */
function check(ours, tags) {
  try {
    return { code: 0, out: execFileSync("node", [CLI, ours], { input: JSON.stringify(tags), encoding: "utf8", stdio: "pipe" }) };
  } catch (error) {
    return { code: error.status, out: `${error.stdout}${error.stderr}` };
  }
}

test("a packaging tag is not a release", () => {
  assert.equal(newestRelease(["docker/4.19.2-r0", "4.19.2", "4.19.1", "upstream/4.6.0"]), "4.19.2");
  assert.equal(newerRelease("4.19.2", ["docker/4.19.2-r0", "4.19.2"]), null);
  assert.equal(check("4.19.2", ["docker/4.19.2-r0", "4.19.2"]).code, 0);
});

test("a newer plain release is still reported, whatever else is tagged", () => {
  assert.equal(newerRelease("4.19.2", ["docker/4.19.2-r0", "4.19.3", "4.19.2"]), "4.19.3");
  const run = check("4.19.2", ["docker/4.19.3-r0", "4.19.3", "4.19.2"]);
  assert.equal(run.code, 1);
  assert.match(run.out, /::error::coturn 4\.19\.3 is out and the relays run 4\.19\.2/);
});

test("versions compare by number, not as text", () => {
  assert.equal(newestRelease(["4.9.0", "4.19.0", "4.10.1"]), "4.19.0");
  assert.equal(newerRelease("4.19.2", ["4.9.9", "4.18.10"]), null);
  assert.equal(newestRelease(["v4.20.0", "4.19.2"]), "4.20.0");
});

test("a list with no release in it is an error, not a pass", () => {
  assert.equal(check("4.19.2", ["docker/4.19.2-r0"]).code, 2);
  assert.equal(check("4.19.2", []).code, 2);
  assert.throws(() => newerRelease("docker/4.19.2", ["4.19.2"]), /not a release version/);
});
