import { test } from "node:test";
import assert from "node:assert/strict";
import { promoteAction } from "./promote-action.mjs";

const TAG = "agent-v0.15.33";

test("a prerelease is promoted to latest", () => {
  const d = promoteAction({ tag: TAG, release: { draft: false, prerelease: true }, latest: "agent-v0.15.32" });
  assert.equal(d.action, "promote");
  assert.match(d.message, /agent-v0\.15\.33.*latest.*agent-v0\.15\.32/);
});

test("a release that is already latest is left alone (a re-run after the promotion)", () => {
  assert.equal(promoteAction({ tag: TAG, release: { draft: false, prerelease: false }, latest: TAG }).action, "keep");
});

test("negative control: a full release that is not latest is made latest, not kept", () => {
  assert.equal(promoteAction({ tag: TAG, release: { draft: false, prerelease: false }, latest: "agent-v0.15.32" }).action, "promote");
  assert.equal(promoteAction({ tag: TAG, release: { draft: false, prerelease: false }, latest: null }).action, "promote");
});

test("no release, or a draft, is refused: there is nothing published to promote", () => {
  assert.equal(promoteAction({ tag: TAG, release: null, latest: "agent-v0.15.32" }).action, "refuse");
  assert.equal(promoteAction({ tag: TAG, release: { draft: true, prerelease: true }, latest: null }).action, "refuse");
});

test("malformed facts fail instead of guessing", () => {
  assert.throws(() => promoteAction({ tag: "v0.15.33", release: null, latest: null }), /agent-vX.Y.Z/);
  assert.throws(() => promoteAction({ tag: TAG, release: { draft: false }, latest: null }), /prerelease/);
  assert.throws(() => promoteAction({ tag: TAG, release: { draft: false, prerelease: true } }), /latest/);
  assert.throws(() => promoteAction({ tag: TAG, latest: null }), /looked up/);
});
