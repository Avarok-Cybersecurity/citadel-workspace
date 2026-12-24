/** The VPN proof's rendered files: its start-up file, its unit, and that nothing of the relay's changes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { VPN_PROOF } from "../limits.mjs";
import { render } from "../render.mjs";
import { PASSWORD_CREDENTIAL, removalFiles, renderVpnProof, stagingStun, stagingTenantSuffix } from "../render-vpn-proof.mjs";
import { proofInventory, WORKSPACE } from "./vpn-proof-fixture.mjs";

const exitFiles = () => renderVpnProof(proofInventory(), "turn1", WORKSPACE);
const relayFiles = () => renderVpnProof(proofInventory(), "turn2", WORKSPACE);

test("the exit's start-up file: role server, dual-stack, the 300 Mbit/s cap, the two other accounts", () => {
  const t = exitFiles()["vpn-proof.toml"];
  for (const line of [
    "version = 1",
    'server = "proof.staging.example.net:12349"',
    'username = "vpnproof-turn1"',
    `password_file = "${PASSWORD_CREDENTIAL}"`,
    "udp_port = 7600",
    'accept = ["vpnproof-turn2", "vpnproof-mac"]',
    "[exit]",
    `device = "${VPN_PROOF.device}"`,
    'uplink = "ens3"',
    `v4_pool = "${VPN_PROOF.v4Pool}"`,
    `v6_prefix = "${VPN_PROOF.v6Prefix}"`,
    'resolvers = ["9.9.9.9", "2620:fe::fe"]',
    "block_private_destinations = true",
    "bandwidth_kbps_total = 300000",
    'nft = "/usr/sbin/nft"',
  ]) assert.ok(t.split("\n").includes(line), line);
  assert.doesNotMatch(t, /\[relay\]/);
  assert.doesNotMatch(t, /password\s*=/, "the password is a credential, never in the file");
});

test("the relay's start-up file: Volunteer Mode with VPN relay on, and no exit", () => {
  const t = relayFiles()["vpn-proof.toml"];
  assert.match(t, /^\[relay\]\nvpn_relay = true\n$/m);
  assert.match(t, /^accept = \["vpnproof-turn1", "vpnproof-mac"\]$/m);
  assert.doesNotMatch(t, /\[exit\]|device|uplink/);
});

test("the unit runs as its own user under CPU, memory and task ceilings; only the exit administers the network", () => {
  const [exit, relay] = [exitFiles()["citadel-vpn-proof.service"], relayFiles()["citadel-vpn-proof.service"]];
  for (const u of [exit, relay]) {
    for (const line of [`User=${VPN_PROOF.user}`, `CPUQuota=${VPN_PROOF.cpuQuota}`, `MemoryMax=${VPN_PROOF.memoryMax}`, "MemorySwapMax=0", `TasksMax=${VPN_PROOF.tasksMax}`,
      "NoNewPrivileges=yes", "ProtectSystem=strict", "LoadCredential=password:/etc/citadel-vpn-proof/password"]) {
      assert.ok(u.split("\n").includes(line), line);
    }
    assert.match(u, /--vpn-startup \/etc\/citadel-vpn-proof\/vpn-proof\.toml/);
    assert.match(u, /--bind 127\.0\.0\.1:\d+ --no-tls/, "its control socket stays on loopback");
    assert.match(u, new RegExp(`--stun-servers ${stagingStun().join(",").replaceAll(".", "\\.")} `));
    assert.ok(u.includes(` --tenant-host-suffix ${stagingTenantSuffix()} `));
    assert.match(stagingTenantSuffix(), /^\.[a-z0-9.-]+$/);
    assert.doesNotMatch(u, /^WantedBy=/m, "a guest: never started at boot");
  }
  assert.match(exit, /^AmbientCapabilities=CAP_NET_ADMIN$/m);
  assert.match(exit, /^CapabilityBoundingSet=CAP_NET_ADMIN$/m);
  assert.match(relay, /^AmbientCapabilities=$/m);
  assert.match(relay, /^CapabilityBoundingSet=$/m);
});

test("only the exit gets the IPv6 guard; each role is told its port and, for the exit, its uplink", () => {
  assert.ok(exitFiles()["vpn-proof-v6-guard.nft"].includes('meta nfproto ipv6 iifname != "cvpnproof0" oifname != "cvpnproof0" drop'));
  assert.equal(relayFiles()["vpn-proof-v6-guard.nft"], undefined);
  assert.match(exitFiles()["vpn-proof.env"], /^ROLE=exit\nPORT=7600\nDEVICE=cvpnproof0\nUPLINK=ens3$/m);
  assert.match(relayFiles()["vpn-proof.env"], /^ROLE=relay\nPORT=7600\nDEVICE=cvpnproof0\nUPLINK=$/m);
});

test("the proof changes nothing the relay is given: render.mjs is the same with and without it", () => {
  const without = proofInventory();
  for (const s of without.servers) s.vpn_proof = false;
  for (const id of ["turn1", "turn2"]) assert.deepEqual(render(proofInventory(), id), render(without, id));
  for (const files of [exitFiles(), relayFiles()]) {
    for (const name of Object.keys(files)) assert.equal(name in render(proofInventory(), "turn1"), false, name);
  }
});

test("nothing is rendered for a server without a role, or before the workspace server is named", () => {
  const i = proofInventory();
  i.servers.push({ ...i.servers[1], id: "turn3", host: "turn3.example.net", ipv4: "192.0.2.13", ipv6: "2001:db8:5:300::13", upgrade_at: "11:00", reboot_at: "12:00", vpn_proof: false });
  assert.throws(() => renderVpnProof(i, "turn3", WORKSPACE), /no vpn_proof role/);
  assert.throws(() => renderVpnProof(proofInventory(), "turn1", undefined), /VPN_PROOF_SERVER/);
  assert.throws(() => renderVpnProof(proofInventory(), "turn1", "unset"), /VPN_PROOF_SERVER/);
});

test("removal renders only the env, the same as the install's, and needs no workspace", () => {
  for (const id of ["turn1", "turn2"]) {
    const files = removalFiles(proofInventory(), id);
    assert.deepEqual(Object.keys(files), ["vpn-proof.env"]);
    assert.equal(files["vpn-proof.env"], renderVpnProof(proofInventory(), id, WORKSPACE)["vpn-proof.env"]);
  }
});
