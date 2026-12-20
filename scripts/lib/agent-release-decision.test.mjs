import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, parseVersion } from "./agent-release-decision.mjs";

test("a version with no release yet needs one", () => {
  assert.equal(decide({ version: "0.8.0", latestReleased: "0.7.0", changedSinceLatest: true, changedSinceUnreleasedTag: null, prereleased: false }).state, "needs-release");
  assert.equal(decide({ version: "0.1.0", latestReleased: null, changedSinceLatest: true, changedSinceUnreleasedTag: null, prereleased: false }).state, "needs-release");
});

test("the released version, unchanged, is released", () => {
  assert.equal(decide({ version: "0.7.0", latestReleased: "0.7.0", changedSinceLatest: false, changedSinceUnreleasedTag: null, prereleased: false }).state, "released");
});

test("an agent changed under a released version must be bumped", () => {
  const d = decide({ version: "0.7.0", latestReleased: "0.7.0", changedSinceLatest: true, changedSinceUnreleasedTag: null, prereleased: false });
  assert.equal(d.state, "needs-bump");
  assert.match(d.reason, /bump/);
});

test("versions compare numerically, not as text", () => {
  assert.equal(decide({ version: "0.10.0", latestReleased: "0.9.0", changedSinceLatest: false, changedSinceUnreleasedTag: null, prereleased: false }).state, "needs-release");
  assert.throws(() => decide({ version: "0.9.0", latestReleased: "0.10.0", changedSinceLatest: false, changedSinceUnreleasedTag: null, prereleased: false }), /older/);
});

// #377's case: agent-v0.15.13 tagged at 8f6f76ec, its release not yet published (0.15.11 was the
// latest), and the PR changes the updater after that commit. The release from the tag misses it.
test("a PR that changes the agent after its version's unreleased tag must bump", () => {
  const pr = { version: "0.15.13", latestReleased: "0.15.11", changedSinceLatest: true, prereleased: false };
  const d = decide({ ...pr, changedSinceUnreleasedTag: true });
  assert.equal(d.state, "needs-bump");
  assert.match(d.reason, /agent-v0\.15\.13 was tagged/);
  assert.equal(decide({ ...pr, changedSinceUnreleasedTag: false, prereleased: false }).state, "needs-release", "the tagged commit already has it");
  assert.equal(decide({ ...pr, changedSinceUnreleasedTag: null, prereleased: false }).state, "needs-release", "no such tag, or a deploy that moves it");
  assert.equal(decide({ version: "0.1.0", latestReleased: null, changedSinceLatest: true, changedSinceUnreleasedTag: true, prereleased: false }).state, "needs-bump");
});

test("the unreleased-tag input has no default", () => {
  assert.throws(() => decide({ version: "0.8.0", latestReleased: "0.7.0", changedSinceLatest: true, prereleased: false }), /true, false or null/);
});

// deploy.yml publishes the agent as a prerelease, deploys the site, then promotes it. A run whose
// site deploy failed leaves the prerelease behind; the next run deploys and promotes it, and must
// neither release it again (the release exists) nor refuse it.
test("a prerelease left by a deploy that never finished needs promotion, not a release", () => {
  const left = { version: "0.15.33", latestReleased: "0.15.32", changedSinceLatest: true, prereleased: true };
  const d = decide({ ...left, changedSinceUnreleasedTag: false });
  assert.equal(d.state, "needs-promotion");
  assert.match(d.reason, /agent-v0\.15\.33 is a prerelease/);
  assert.equal(decide({ ...left, latestReleased: null, changedSinceUnreleasedTag: false }).state, "needs-promotion");
});

test("negative control: an agent changed since its unpromoted prerelease must bump", () => {
  const left = { version: "0.15.33", latestReleased: "0.15.32", changedSinceLatest: true, prereleased: true };
  assert.equal(decide({ ...left, changedSinceUnreleasedTag: true }).state, "needs-bump");
});

test("a prerelease must be compared with its tag, and the prerelease input has no default", () => {
  const left = { version: "0.15.33", latestReleased: "0.15.32", changedSinceLatest: true, prereleased: true };
  assert.throws(() => decide({ ...left, changedSinceUnreleasedTag: null }), /compared/);
  assert.throws(() => decide({ version: "0.8.0", latestReleased: "0.7.0", changedSinceLatest: true, changedSinceUnreleasedTag: null }), /prereleased must be/);
});

test("a malformed version fails instead of guessing", () => {
  assert.throws(() => parseVersion("0.8"), /MAJOR/);
  assert.throws(() => parseVersion("v0.8.0"), /MAJOR/);
});
