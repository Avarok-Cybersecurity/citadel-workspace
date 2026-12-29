/**
 * The start-up files the renderer writes, kept beside it: the agent's own parser reads these same
 * three files in its tests (kernel/vpn/startup/tests.rs), so a field one side changes and the other
 * does not fails on both sides.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderVpnProof } from "../render-vpn-proof.mjs";
import { proofInventory, TARGETS, WORKSPACE } from "./vpn-proof-fixture.mjs";

const sample = (role) => readFileSync(new URL(`./vpn-proof-startup-${role}.toml`, import.meta.url), "utf8");

test("the exit's start-up file is the sample the agent's parser reads", () => {
  assert.equal(renderVpnProof(proofInventory(), "turn1", { workspaceServer: WORKSPACE })["vpn-proof.toml"], sample("exit"));
});

test("the client's start-up file is the sample the agent's parser reads", () => {
  const files = renderVpnProof(proofInventory(), "turn2", { workspaceServer: WORKSPACE, targets: TARGETS });
  assert.equal(files["vpn-proof.toml"], sample("client"));
});

test("an exit serving its workspace has the sample the agent's parser reads, and names nobody", () => {
  const files = renderVpnProof(proofInventory(), "turn1", { workspaceServer: WORKSPACE, audience: "workspace" });
  assert.equal(files["vpn-proof.toml"], sample("exit-workspace"));
  assert.doesNotMatch(files["vpn-proof.toml"], /^accept/m);
});

test("only an exit serves the workspace, and the audience is a known one", () => {
  const client = { workspaceServer: WORKSPACE, targets: TARGETS, audience: "workspace" };
  assert.throws(() => renderVpnProof(proofInventory(), "turn2", client), /the exit's/);
  const unknown = { workspaceServer: WORKSPACE, audience: "everyone" };
  assert.throws(() => renderVpnProof(proofInventory(), "turn1", unknown), /--audience is "workspace" or absent/);
});

test("no start-up file names a key the agent retired", () => {
  for (const role of ["exit", "client", "exit-workspace"]) assert.doesNotMatch(sample(role), /hold_limit_secs|verdict_good_for_secs/);
});
