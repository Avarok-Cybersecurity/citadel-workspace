/** The VPN proof's inventory fields: its port can never land on a port of the live relay. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PORTS, VPN_PROOF, WT } from "../limits.mjs";
import { ephemeralRange, proofServers, readVpnProof, readWorkspaceServer, refusedPorts } from "../vpn-proof-inventory.mjs";
import { proofInventory, WORKSPACE } from "./vpn-proof-fixture.mjs";

const withPort = (port, id = "turn1") => {
  const i = proofInventory();
  i.servers.find((s) => s.id === id).vpn_proof.port = port;
  return i;
};

test("a valid proof inventory names one exit and one relay, each with its own account", () => {
  const { exit, relay } = proofServers(readVpnProof(proofInventory()));
  assert.equal(exit.id, "turn1");
  assert.equal(relay.id, "turn2");
  assert.equal(exit.username, "vpnproof-turn1");
  assert.deepEqual(exit.peers, ["vpnproof-turn2", VPN_PROOF.macAccount]);
  assert.deepEqual(relay.peers, ["vpnproof-turn1", VPN_PROOF.macAccount]);
});

test("the ephemeral range is read from the sysctl file the relays are given", () => {
  const conf = readFileSync(new URL("../server/sysctl.conf", import.meta.url), "utf8");
  assert.match(conf, /^net\.ipv4\.ip_local_port_range = 10240 49151$/m);
  assert.deepEqual(ephemeralRange(), [10240, 49151]);
});

test("a port inside coturn's listening ports, its relay range, the edge's or the ephemeral range is refused", () => {
  const refused = [PORTS.turn, PORTS.turn + 1, PORTS.tls, PORTS.tls + 1, 5349, 5350, PORTS.relayMin, 50000, PORTS.relayMax,
    WT.port, WT.statusPort, PORTS.ssh, PORTS.acme, 10240, 30000, 49151, VPN_PROOF.natMin, VPN_PROOF.natMax, 80, 1023];
  for (const port of refused) assert.throws(() => readVpnProof(withPort(port)), /vpn_proof\.port/, String(port));
  assert.ok(refusedPorts().some(([lo, hi]) => lo <= 49152 && 49152 <= hi));
});

test("the exit's translation range is clear of every port coturn and the edge use", () => {
  for (const port of [PORTS.turn, PORTS.turn + 1, PORTS.tls, PORTS.tls + 1, WT.port, WT.statusPort]) {
    assert.ok(port < VPN_PROOF.natMin || port > VPN_PROOF.natMax, String(port));
  }
  assert.ok(VPN_PROOF.natMax < PORTS.relayMin, "the replies would be marked untracked by coturn's raw chain");
});

test("an inventory that could misconfigure the proof is refused, naming the field", () => {
  for (const [change, why] of [
    [(i) => (i.servers[0].vpn_proof.role = "server"), /role is exit or relay/],
    [(i) => (i.servers[0].vpn_proof.uplink = "ens3\" accept"), /uplink/],
    [(i) => delete i.servers[0].vpn_proof.uplink, /uplink/],
    [(i) => (i.servers[1].vpn_proof.uplink = "ens3"), /unknown field uplink/],
    [(i) => (i.servers[0].vpn_proof.extra = 1), /unknown field extra/],
    [(i) => delete i.servers[0].vpn_proof, /vpn_proof is false or/],
    [(i) => (i.servers[1].vpn_proof = { role: "exit", port: 7601, uplink: "ens3" }), /one exit and one relay/],
    [(i) => (i.servers[1].vpn_proof = false), /one exit and one relay/],
    [(i) => (i.vpn_proof_server = "proof.example.net:12349"), /vpn_proof_server is never committed/],
    [(i) => (i.servers[0].vpn_proof.port = 7600.5), /vpn_proof\.port/],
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

test("the committed inventory is a valid proof inventory", () => {
  const real = JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8"));
  assert.doesNotThrow(() => readVpnProof(real));
});
