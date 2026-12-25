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

// A hosted staging workspace has no port: the agent dials `<org><suffix>` as wss://<host>/ on 443
// only under the --tenant-host-suffix its unit is given (kernel/server_address.rs). Anything else
// without a port would be dialled over TCP with none, and production's tenants are never a target.
test("a hosted staging workspace is its bare host under the unit's tenant suffix, and only that", () => {
  const suffix = stagingTenantSuffix();
  assert.equal(readWorkspaceServer(`acme${suffix}`), `acme${suffix}`);
  for (const bad of [`a.b${suffix}`, suffix.slice(1), `-x${suffix}`, "acme.work.avarok.net", `wss://acme${suffix}/`, `ACME${suffix}`]) {
    assert.throws(() => readWorkspaceServer(bad), /VPN_PROOF_SERVER/, bad);
  }
});

test("the committed inventory is a valid proof inventory", () => {
  const real = JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8"));
  assert.doesNotThrow(() => readVpnProof(real));
});
