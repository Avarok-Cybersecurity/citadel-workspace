/** The VPN proof's rendered files: its start-up files, its units, and that nothing of the relay's changes. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { VPN_PROOF } from "../limits.mjs";
import { render } from "../render.mjs";
import { PASSWORD_CREDENTIAL, removalFiles, renderVpnProof, stagingStun, stagingTenantSuffix } from "../render-vpn-proof.mjs";
import { proofInventory, TARGETS, WORKSPACE } from "./vpn-proof-fixture.mjs";

const exitFiles = () => renderVpnProof(proofInventory(), "turn1", { workspaceServer: WORKSPACE });
const clientFiles = () => renderVpnProof(proofInventory(), "turn2", { workspaceServer: WORKSPACE, targets: TARGETS });

test("the exit's start-up file: role server, dual-stack, the 300 Mbit/s cap, the client's account its only peer", () => {
  const t = exitFiles()["vpn-proof.toml"];
  for (const line of [
    "version = 1",
    'server = "proof.staging.example.net:12349"',
    'username = "vpnproof-turn1"',
    `password_file = "${PASSWORD_CREDENTIAL}"`,
    'accept = ["vpnproof-turn2"]',
    "[exit]",
    `device = "${VPN_PROOF.device}"`,
    'uplink = "ens3"',
    `v4_pool = "${VPN_PROOF.v4Pool}"`,
    `v6_prefix = "${VPN_PROOF.v6Prefix}"`,
    'resolvers = ["9.9.9.9", "2620:fe::fe"]',
    "block_private_destinations = true",
    "bandwidth_kbps_total = 300000",
    'offload = "off"',
    'nft = "/usr/sbin/nft"',
  ]) assert.ok(t.split("\n").includes(line), line);
  assert.doesNotMatch(t, /\[relay\]|\[client\]/);
  assert.doesNotMatch(t, /password\s*=/, "the password is a credential, never in the file");
});

test("the unit runs as its own user under CPU, memory and task ceilings; only the exit administers the network", () => {
  const [exit, client] = [exitFiles()["citadel-vpn-proof.service"], clientFiles()["citadel-vpn-proof.service"]];
  for (const u of [exit, client]) {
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
  assert.match(client, /^AmbientCapabilities=$/m);
  assert.match(client, /^CapabilityBoundingSet=$/m);
  assert.match(client, /^PrivateDevices=yes$/m, "the client's device is handed to it by its helper");
});

test("only the exit gets the IPv6 guard; each role is told its port and, for the exit, its uplink", () => {
  assert.ok(exitFiles()["vpn-proof-v6-guard.nft"].includes('meta nfproto ipv6 iifname != "cvpnproof0" oifname != "cvpnproof0" drop'));
  assert.equal(clientFiles()["vpn-proof-v6-guard.nft"], undefined);
  assert.match(exitFiles()["vpn-proof.env"], /^ROLE=exit\nDEVICE=cvpnproof0\nUPLINK=ens3$/m);
  assert.match(clientFiles()["vpn-proof.env"], /^ROLE=client\nDEVICE=cvpnproof0\nUPLINK=ens3$/m);
});

test("the proof changes nothing the relay is given: render.mjs is the same with and without it", () => {
  const without = proofInventory();
  for (const s of without.servers) s.vpn_proof = false;
  for (const id of ["turn1", "turn2"]) assert.deepEqual(render(proofInventory(), id), render(without, id));
  for (const files of [exitFiles(), clientFiles()]) {
    for (const name of Object.keys(files)) assert.equal(name in render(proofInventory(), "turn1"), false, name);
  }
});

test("nothing is rendered for a server without a role, or before the workspace server is named", () => {
  const i = proofInventory();
  i.servers.push({ ...i.servers[1], id: "turn3", host: "turn3.example.net", ipv4: "192.0.2.13", ipv6: "2001:db8:5:300::13", upgrade_at: "11:00", reboot_at: "12:00", vpn_proof: false });
  assert.throws(() => renderVpnProof(i, "turn3", { workspaceServer: WORKSPACE }), /no vpn_proof role/);
  assert.throws(() => renderVpnProof(proofInventory(), "turn1", { workspaceServer: undefined }), /VPN_PROOF_SERVER/);
  assert.throws(() => renderVpnProof(proofInventory(), "turn1", { workspaceServer: "unset" }), /VPN_PROOF_SERVER/);
});

test("removal renders only the env, the same as the install's, and needs no workspace", () => {
  for (const id of ["turn1", "turn2"]) {
    const files = removalFiles(proofInventory(), id);
    assert.deepEqual(Object.keys(files), ["vpn-proof.env"]);
    assert.equal(files["vpn-proof.env"], (id === "turn1" ? exitFiles : clientFiles)()["vpn-proof.env"]);
  }
});

test("the deregister is the agent's own command line plus --vpn-deregister, once, with no capability", () => {
  for (const files of [exitFiles(), clientFiles()]) {
    const agent = files["citadel-vpn-proof.service"];
    const once = files["citadel-vpn-proof-deregister.service"];
    const exec = (u) => u.match(/^ExecStart=(.*)$/m)[1];
    assert.equal(exec(once), `${exec(agent)} --vpn-deregister`);
    for (const line of ["Type=oneshot", `User=${VPN_PROOF.user}`, "LoadCredential=password:/etc/citadel-vpn-proof/password",
      "StateDirectory=citadel-vpn-proof", "Environment=HOME=/var/lib/citadel-vpn-proof", "AmbientCapabilities=", "CapabilityBoundingSet=", "PrivateDevices=yes"]) {
      assert.ok(once.split("\n").includes(line), line);
    }
    assert.match(once, /^TimeoutStartSec=\d+$/m, "a server that never answers cannot hold the teardown");
    assert.doesNotMatch(once, /^(Restart=|WantedBy=)/m);
    assert.match(files["vpn-proof.env"], /^DEREGISTER_UNIT=citadel-vpn-proof-deregister$/m);
  }
});

test("an agent that ended is started again for as long as it is installed, and not in a hurry", () => {
  for (const files of [exitFiles(), clientFiles()]) {
    const u = files["citadel-vpn-proof.service"];
    // systemd's default gives up after five starts in ten seconds; 0 turns that off.
    assert.match(u, /^\[Unit\][^[]*^StartLimitIntervalSec=0$/m);
    assert.doesNotMatch(u, /^StartLimitBurst=/m);
    assert.match(u, /^\[Service\][^[]*^Restart=always$/m);
    assert.ok(Number(/^RestartSec=(\d+)$/m.exec(u)[1]) >= 10, "a refused password is not tried again at once");
  }
});

test("removal stops the unit itself, which also ends one waiting to start again", () => {
  const install = readFileSync(new URL("../server/install-vpn-proof.sh", import.meta.url), "utf8");
  const stop = install.indexOf('act systemctl stop "$UNIT"');
  assert.ok(stop > 0 && install.slice(stop - 80, stop).includes('systemctl cat "$UNIT"'), "whenever the unit is installed, not only while it is active");
});
