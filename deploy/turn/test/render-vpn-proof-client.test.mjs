/**
 * The VPN proof's client (turn2 in the fixture): its [client] section in the format lane vpn-sdk
 * implements, its own helper, and a scope that can never carry the relay host's own traffic.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { VPN_PROOF } from "../limits.mjs";
import { renderVpnProof } from "../render-vpn-proof.mjs";
import { inside, sendThrough } from "../vpn-proof-targets.mjs";
import { proofInventory, TARGETS, WORKSPACE } from "./vpn-proof-fixture.mjs";

const client = (targets) => renderVpnProof(proofInventory(), "turn2", { workspaceServer: WORKSPACE, targets });
const servers = () => proofInventory().servers;

test("the client's start-up file: the exit's account, host routes only, its routes held while its agent lives, its own helper", () => {
  const t = client(TARGETS)["vpn-proof.toml"];
  const section = t.slice(t.indexOf("[client]"));
  assert.equal(section, `[client]
exit = "vpnproof-turn1"
send_through = ["9.9.9.9/32", "2620:fe::fe/128", "149.112.112.112/32", "2620:fe::9/128"]
local_network = false
include_citadel = false
records = "server_setting"
records_days_agreed = 0
on_agent_gone = "hold"
profile = "balanced"
path = "automatic"
helper_socket = "${VPN_PROOF.helper.socket}"
`);
  assert.match(t, /^accept = \["vpnproof-turn1"\]$/m);
  assert.doesNotMatch(t, /\[exit\]|\[relay\]|"all"|0\.0\.0\.0|::\/0|dns/);
});

test("its helper is the proof's own: own socket, journal and callers file, never enabled, under ceilings", () => {
  const u = client(TARGETS)[`${VPN_PROOF.helper.unit}.service`];
  const h = VPN_PROOF.helper;
  assert.ok(u.includes(`ExecStart=${h.binary} serve --socket ${h.socket} --journal-dir ${h.journalDir} --callers ${h.callers} --recovery-retry-secs ${h.recoveryRetrySeconds}\n`));
  // The same flags as the packaged unit, so one the helper comes to require is missed here first.
  const flags = (t) => t.match(/^ExecStart=.*$/m)[0].match(/--[a-z-]+/g).sort();
  assert.deepEqual(flags(u), flags(readFileSync(new URL("../../../packaging/linux/citadel-vpn-helper.service", import.meta.url), "utf8")));
  assert.match(u, /^RuntimeDirectory=citadel-vpn-proof-helper$/m);
  assert.match(u, /^StateDirectory=citadel-vpn-proof-helper$/m);
  assert.match(u, /^CapabilityBoundingSet=CAP_NET_ADMIN CAP_SYS_PTRACE$/m);
  assert.match(u, /^MemoryMax=128M$/m);
  assert.doesNotMatch(u, /^WantedBy=|citadel-vpn-helper\.sock|\/var\/lib\/citadel-vpn-helper\b/m, "never the shipped helper's names");
  const agent = client(TARGETS)["citadel-vpn-proof.service"];
  assert.match(agent, new RegExp(`^Requires=${h.unit}\\.service$`, "m"));
});

test("the targets file and the addresses that must stay on the uplink", () => {
  const files = client(TARGETS);
  assert.equal(files["vpn-proof-targets.txt"], "9.9.9.9\n2620:fe::fe\n149.112.112.112\n2620:fe::9\n");
  assert.equal(files["vpn-proof-keep.txt"], `${servers().flatMap((s) => [s.ipv4, s.ipv6]).join("\n")}\n`);
});

test("the scope refuses anything that could carry the relay host's own traffic", () => {
  for (const [targets, why] of [
    [undefined, /VPN_PROOF_TARGETS is not set/],
    ["", /VPN_PROOF_TARGETS is not set/],
    ["0.0.0.0/0", /not one literal address/],
    ["149.112.112.0/24", /not one literal address/],
    ["iperf.example.net", /not one literal address/],
    ["10.1.2.3", /not a public address \(10\.0\.0\.0\/8\)/],
    ["192.168.1.1", /not a public address/],
    ["198.51.100.7", /not a public address/],
    ["fd00::1", /not a public address/],
    ["2001:db8::7", /not a public address/],
    ["::ffff:1.2.3.4", /not one literal address/],
    ["192.0.2.11", /not a public address/],
    ["9.9.9.9", /named twice/],
    ["2620:00fe:0:0::fe", /named twice/],
    [Array.from({ length: VPN_PROOF.maxTargets + 1 }, (_, i) => `149.112.112.${i + 1}`).join(","), /at most/],
  ]) assert.throws(() => client(targets), why, String(targets));
});

test("a relay's own address is refused even where it is public: the carrier never enters its own tunnel", () => {
  const i = proofInventory();
  i.servers[0].ipv4 = "149.112.112.112";
  assert.throws(() => sendThrough(TARGETS, i.servers), /149\.112\.112\.112 is a relay's own address/);
  i.servers[0].ipv6 = "2620:fe::9";
  assert.throws(() => sendThrough("2620:0fe::9", i.servers), /a relay's own address/);
});

test("the exit is given no targets", () => {
  assert.throws(() => renderVpnProof(proofInventory(), "turn1", { workspaceServer: WORKSPACE, targets: TARGETS }), /--targets is the client's/);
});

test("address containment, both families, spelled any way", () => {
  assert.equal(inside("10.255.0.1", "10.0.0.0/8"), true);
  assert.equal(inside("11.0.0.1", "10.0.0.0/8"), false);
  assert.equal(inside("2001:db8:ffff::1", "2001:db8::/32"), true);
  assert.equal(inside("2001:db9::1", "2001:db8::/32"), false);
  assert.equal(inside("2620:fe::fe", "8000::/1"), false);
  assert.equal(inside("fe80::1", "8000::/1"), true);
  assert.equal(inside("10.0.0.1", "::/3"), false, "families never mix");
});
