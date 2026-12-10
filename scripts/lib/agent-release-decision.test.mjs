import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, parseVersion } from "./agent-release-decision.mjs";

test("a version with no release yet needs one", () => {
  assert.equal(decide({ version: "0.8.0", latestReleased: "0.7.0", changedSinceLatest: true, changedSinceUnreleasedTag: null }).state, "needs-release");
  assert.equal(decide({ version: "0.1.0", latestReleased: null, changedSinceLatest: true, changedSinceUnreleasedTag: null }).state, "needs-release");
});

test("the released version, unchanged, is released", () => {
  assert.equal(decide({ version: "0.7.0", latestReleased: "0.7.0", changedSinceLatest: false, changedSinceUnreleasedTag: null }).state, "released");
});

test("an agent changed under a released version must be bumped", () => {
  const d = decide({ version: "0.7.0", latestReleased: "0.7.0", changedSinceLatest: true, changedSinceUnreleasedTag: null });
  assert.equal(d.state, "needs-bump");
  assert.match(d.reason, /bump/);
});

test("versions compare numerically, not as text", () => {
  assert.equal(decide({ version: "0.10.0", latestReleased: "0.9.0", changedSinceLatest: false, changedSinceUnreleasedTag: null }).state, "needs-release");
  assert.throws(() => decide({ version: "0.9.0", latestReleased: "0.10.0", changedSinceLatest: false, changedSinceUnreleasedTag: null }), /older/);
});

// #377's case: agent-v0.15.13 tagged at 8f6f76ec, its release not yet published (0.15.11 was the
// latest), and the PR changes the updater after that commit. The release from the tag misses it.
test("a PR that changes the agent after its version's unreleased tag must bump", () => {
  const pr = { version: "0.15.13", latestReleased: "0.15.11", changedSinceLatest: true };
  const d = decide({ ...pr, changedSinceUnreleasedTag: true });
  assert.equal(d.state, "needs-bump");
  assert.match(d.reason, /agent-v0\.15\.13 was tagged/);
  assert.equal(decide({ ...pr, changedSinceUnreleasedTag: false }).state, "needs-release", "the tagged commit already has it");
  assert.equal(decide({ ...pr, changedSinceUnreleasedTag: null }).state, "needs-release", "no such tag, or a deploy that moves it");
  assert.equal(decide({ version: "0.1.0", latestReleased: null, changedSinceLatest: true, changedSinceUnreleasedTag: true }).state, "needs-bump");
});

test("the unreleased-tag input has no default", () => {
  assert.throws(() => decide({ version: "0.8.0", latestReleased: "0.7.0", changedSinceLatest: true }), /true, false or null/);
});

test("a malformed version fails instead of guessing", () => {
  assert.throws(() => parseVersion("0.8"), /MAJOR/);
  assert.throws(() => parseVersion("v0.8.0"), /MAJOR/);
});
