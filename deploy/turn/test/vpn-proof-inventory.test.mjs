/** The VPN proof's inventory fields: a role and an uplink per server, and no port of its own. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PORTS, VPN_PROOF, WT } from "../limits.mjs";
import { proofServers, readVpnProof, readWorkspaceServer } from "../vpn-proof-inventory.mjs";
import { stagingTenantSuffix } from "../render-vpn-proof-units.mjs";
import { proofInventory, WORKSPACE } from "./vpn-proof-fixture.mjs";

test("a valid proof inventory names one exit and one client, each with its own account and only the other as a peer", () => {
  const { exit, client } = proofServers(readVpnProof(proofInventory()));
  assert.equal(exit.id, "turn1");
  assert.equal(client.id, "turn2");
  assert.equal(exit.username, "vpnproof-turn1");
  assert.deepEqual(exit.peers, ["vpnproof-turn2"]);
  assert.deepEqual(client.peers, ["vpnproof-turn1"]);
});

test("a proof port, which an earlier inventory had, is refused by name", () => {
  const i = proofInventory();
  i.servers[0].vpn_proof.port = 7600;
  assert.throws(() => readVpnProof(i), /vpn_proof\.port is gone/);
});

test("the exit's translation range is clear of every port coturn and the edge use", () => {
  for (const port of [PORTS.turn, PORTS.turn + 1, PORTS.tls, PORTS.tls + 1, WT.port, WT.statusPort]) {
    assert.ok(port < VPN_PROOF.natMin || port > VPN_PROOF.natMax, String(port));
  }
  assert.ok(VPN_PROOF.natMax < PORTS.relayMin, "the replies would be marked untracked by coturn's raw chain");
});

test("an inventory that could misconfigure the proof is refused, naming the field", () => {
  for (const [change, why] of [
    [(i) => (i.servers[0].vpn_proof.role = "relay"), /role is exit or client/],
    [(i) => (i.servers[0].vpn_proof.uplink = "ens3\" accept"), /uplink/],
    [(i) => delete i.servers[0].vpn_proof.uplink, /uplink/],
    [(i) => delete i.servers[1].vpn_proof.uplink, /uplink/],
    [(i) => (i.servers[0].vpn_proof.extra = 1), /unknown field extra/],
    [(i) => delete i.servers[0].vpn_proof, /vpn_proof is false or/],
    [(i) => (i.servers[1].vpn_proof = { role: "exit", uplink: "ens3" }), /one exit and one client/],
    [(i) => (i.servers[1].vpn_proof = false), /one exit and one client/],
    [(i) => (i.vpn_proof_server = "proof.example.net:12349"), /vpn_proof_server is never committed/],
  ]) {
    const i = proofInventory();
    change(i);
    assert.throws(() => readVpnProof(i), why);
  }
});

test("no proof anywhere is valid", () => {
  const i = proofInventory();
  for (const s of i.servers) s.vpn_proof = false;
  assert.doesNotThrow(() => readVpnProof(i));
});

test("the workspace address is the operator's <host>:<port>, and missing is refused", () => {
  assert.equal(readWorkspaceServer(WORKSPACE), WORKSPACE);
  for (const bad of [undefined, "", "unset", "proof.example.net", "proof.example.net:70000", "a b:12349"]) {
    assert.throws(() => readWorkspaceServer(bad), /VPN_PROOF_SERVER/);
  }
});

// The proof environment's one host carries its workspaces as paths (deploy/vpn-proof-env/config.mjs
// TENANT_PATH_ROUTING); the agent dials a wss URL as given (kernel/server_address.rs).
test("a hosted workspace is the proof environment's own, whole, and never one of staging's or production's", () => {
  const suffix = stagingTenantSuffix();
  const host = `vpnproof-0123456789ab${suffix}`;
  assert.equal(readWorkspaceServer(`wss://${host}/acme`), `wss://${host}/acme`);
  for (const bad of [
    `acme${suffix}`, `wss://acme${suffix}/`, `wss://acme${suffix}/acme`, `wss://${host}/`, `wss://${host}`, `ws://${host}/acme`, `wss://${host}/acme/x`, `wss://${host}/ACME`,
    `wss://${host}/a"b`, `wss://${host}:443/acme`, `wss://x.${host}/acme`, "wss://vpnproof-0123456789ab.work.avarok.net/acme", "acme.work.avarok.net", host, `wss://vpnproof-0123${suffix}/acme`,
  ]) assert.throws(() => readWorkspaceServer(bad), /VPN_PROOF_SERVER/, bad);
});

test("the committed inventory is a valid proof inventory", () => {
  const real = JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8"));
  assert.doesNotThrow(() => readVpnProof(real));
});
