/** plan.mjs --vpn-proof: every proof file says what changing it does, and the plan names what it touches. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { atRevision, formatPlan, VPN_EFFECTS } from "../plan-vpn-proof.mjs";
import { renderVpnProof } from "../render-vpn-proof.mjs";
import { proofInventory, TARGETS, WORKSPACE } from "./vpn-proof-fixture.mjs";

const EXIT = { workspaceServer: WORKSPACE };
const CLIENT = { workspaceServer: WORKSPACE, targets: TARGETS };
const given = (id) => (id === "turn1" ? EXIT : CLIENT);

test("every file the proof gives either role says what changing it does", () => {
  for (const id of ["turn1", "turn2"]) {
    for (const name of Object.keys(renderVpnProof(proofInventory(), id, given(id)))) assert.ok(VPN_EFFECTS[name], `${name} has no stated effect`);
  }
});

test("the exit's plan, against a revision without the proof: every file added, the accepts, the switches, the unpinned agent", () => {
  const p = formatPlan("turn1", "base", { files: {}, note: "nothing at base" }, proofInventory(), EXIT);
  assert.match(p, /^- before: nothing at base$/m);
  for (const name of Object.keys(renderVpnProof(proofInventory(), "turn1", EXIT))) assert.match(p, new RegExp(`^- added: ${name.replaceAll(".", "\\.")} — `, "m"));
  assert.match(p, /sha256 unpinned: setup\.sh refuses until it is pinned/);
  assert.match(p, /^ {4}insert rule inet turn untracked_in iifname "cvpnproof0" accept comment "citadel-vpn-proof"$/m);
  assert.match(p, /accept_ra 1 -> 2 on ens3, the guard, then net\.ipv6\.conf\.all\.forwarding 0 -> 1/);
  assert.match(p, /^\+bandwidth_kbps_total = 300000$/m);
});

test("the client's plan changes no switch, and names its helper and every route its tunnel carries", () => {
  const p = formatPlan("turn2", "base", { files: {}, note: "" }, proofInventory(), CLIENT);
  assert.doesNotMatch(p, /forwarding|accept_ra/);
  assert.match(p, /its own helper citadel-vpn-proof-helper/);
  assert.match(p, /no default route, no DNS change/);
  for (const a of ["9.9.9.9", "2620:fe::fe", ...TARGETS.split(",")]) assert.match(p, new RegExp(`^ {4}${a.replaceAll(".", "\\.")}$`, "m"));
});

test("a file the base already gave the same is not listed; the base is rendered by its own code", () => {
  const files = renderVpnProof(proofInventory(), "turn1", EXIT);
  const p = formatPlan("turn1", "base", { files: { ...files, "vpn-proof.toml": "old\n" }, note: "" }, proofInventory(), EXIT);
  assert.match(p, /^- changed: vpn-proof\.toml/m);
  assert.doesNotMatch(p, /^- (added|changed): vpn-proof\.nft/m);
  const head = atRevision("HEAD", "turn1", EXIT);
  assert.ok(head.note !== "" || Object.keys(head.files).length > 0);
});
