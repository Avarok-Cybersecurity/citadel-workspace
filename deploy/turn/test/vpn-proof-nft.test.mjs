/** The proof's firewall: its own table, the tagged accepts in coturn's, and the Rust guard it mirrors. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PORTS, VPN_PROOF } from "../limits.mjs";
import { proofServers, readVpnProof } from "../vpn-proof-inventory.mjs";
import { AGENT_TABLE, device, proofTable, turnRules, V6_GUARD_TABLE, v6ForwardOnlyTunnel } from "../vpn-proof-nft.mjs";
import { proofInventory } from "./vpn-proof-fixture.mjs";

const rust = (path) => readFileSync(new URL(`../../../citadel-protocol/citadel_vpn/src/${path}`, import.meta.url), "utf8");
const constOf = (source, name) => source.match(new RegExp(`pub const ${name}: &str = "([^"]+)";`))?.[1];

/** What citadel_vpn::v6_forward_only_tunnel writes, read from its source: its writeln! literals in order. */
function rustGuard(tun) {
  const source = rust("ruleset_v6.rs");
  const body = source.slice(source.indexOf("pub fn v6_forward_only_tunnel"), source.indexOf("#[cfg(test)]"));
  const literals = [...body.matchAll(/writeln!\(\s*t,\s*"((?:[^"\\]|\\.)*)"\s*\)/g)].map((m) => m[1]);
  assert.ok(literals.length >= 3, "v6_forward_only_tunnel no longer writes with writeln!(t, \"...\")");
  const table = constOf(source, "V6_GUARD_TABLE");
  return literals
    .map((l) => `${l.replaceAll("\\n", "\n").replaceAll('\\"', '"').replaceAll("{V6_GUARD_TABLE}", table).replaceAll("{tun}", tun).replaceAll("{{", "{").replaceAll("}}", "}")}\n`)
    .join("");
}

const { exit, client } = proofServers(readVpnProof(proofInventory()));
const servers = proofInventory().servers;

test("the IPv6 guard is citadel_vpn's, byte for byte, under the same table name", () => {
  for (const tun of [VPN_PROOF.device, "citun0", "a"]) assert.equal(v6ForwardOnlyTunnel(tun), rustGuard(tun));
  assert.equal(V6_GUARD_TABLE, constOf(rust("ruleset_v6.rs"), "V6_GUARD_TABLE"));
  assert.equal(AGENT_TABLE, constOf(rust("ruleset.rs"), "TABLE"));
});

test("a device name is refused exactly where citadel_vpn refuses it", () => {
  for (const bad of ["", "citun0\" accept #", "CITUN0", "a".repeat(16), "ens3.100"]) assert.throws(() => device(bad));
  for (const good of ["ens3", "eth0", "a".repeat(15), VPN_PROOF.device]) assert.equal(device(good), good);
});

test("the exit's table forwards its tunnel to the uplink only, and never inside or to a relay", () => {
  const t = proofTable(exit, servers);
  const dev = VPN_PROOF.device;
  for (const rule of [
    `iifname "${dev}" oifname != "ens3" counter drop`,
    `oifname "${dev}" iifname != "ens3" counter drop`,
    `iifname "${dev}" ip daddr @denied4 counter drop`,
    `iifname "${dev}" ip6 daddr @denied6 counter drop`,
    `iifname "${dev}" ip daddr @relays4 counter drop`,
    `iifname "${dev}" ip6 daddr @relays6 counter drop`,
  ]) assert.ok(t.includes(`    ${rule}\n`), rule);
  assert.match(t, /chain input \{\n {4}type filter hook input priority -5; policy accept;\n {4}iifname "cvpnproof0" counter drop\n/);
  assert.match(t, /set relays4 \{[^}]*elements = \{ 192\.0\.2\.11, 192\.0\.2\.12 \}/);
  assert.match(t, /10\.0\.0\.0\/8/);
  assert.equal(t.match(/\{/g).length, t.match(/\}/g).length);
  assert.match(t, /^table inet citadel_vpn_proof\ndelete table inet citadel_vpn_proof\ntable inet citadel_vpn_proof \{$/m, "replaced whole, in one transaction");
});

test("the exit translates both families into ports coturn's notrack rule never marks", () => {
  const t = proofTable(exit, servers);
  const range = `${VPN_PROOF.natMin}-${VPN_PROOF.natMax}`;
  assert.ok(VPN_PROOF.natMax < PORTS.relayMin && VPN_PROOF.natMin > PORTS.turn);
  assert.ok(t.includes(`ip saddr ${VPN_PROOF.v4Pool} oifname "ens3" meta l4proto { tcp, udp } masquerade to :${range} fully-random`));
  assert.ok(t.includes(`ip6 saddr ${VPN_PROOF.v6Prefix} oifname "ens3" meta l4proto { tcp, udp } masquerade to :${range} fully-random`));
  // Before the agent's own masquerade (citadel_vpn, priority 100): the first NAT decision is kept.
  assert.match(t, /type nat hook postrouting priority 99;/);
});

test("the client's table holds only the agent's own egress limits: it forwards nothing", () => {
  const t = proofTable(client, servers);
  assert.doesNotMatch(t, /hook forward|hook input|masquerade|cvpnproof0/);
  assert.match(t, /meta skuid "citadel-vpn-proof" oifname != "lo" ip daddr @denied4 counter drop/);
});

test("the accepts in coturn's table are tagged, the reverse forward is replies only, and the tunnel skips notrack", () => {
  const r = turnRules(exit);
  const rules = r.split("\n").filter((l) => /^(insert|add) rule/.test(l));
  assert.equal(rules.length, 5);
  for (const rule of rules) assert.match(rule, /^(insert|add) rule inet turn (input|untracked_in|forward) .* accept comment "citadel-vpn-proof"$/);
  assert.ok(rules.includes(`insert rule inet turn input udp dport 7600 accept comment "citadel-vpn-proof"`));
  assert.ok(rules.includes(`insert rule inet turn untracked_in iifname "cvpnproof0" accept comment "citadel-vpn-proof"`));
  assert.ok(rules.includes(`add rule inet turn forward iifname "ens3" oifname "cvpnproof0" ct state established,related accept comment "citadel-vpn-proof"`));
  assert.doesNotMatch(r, /flush|delete|policy|drop/);
  assert.ok(rules.includes(`insert rule inet turn input iifname "citunb0" ip saddr 10.97.0.0/24 accept comment "citadel-vpn-proof"`), "the bench's own datagrams");
  assert.deepEqual(turnRules(client).split("\n").filter((l) => /rule/.test(l) && !l.startsWith("#")), [
    `insert rule inet turn input udp dport 7600 accept comment "citadel-vpn-proof"`,
    `insert rule inet turn input iifname "citunb0" ip saddr 10.97.0.0/24 accept comment "citadel-vpn-proof"`,
  ]);
  assert.notEqual(`${VPN_PROOF.bench.subnet}.0/24`, VPN_PROOF.v4Pool);
  assert.notEqual(VPN_PROOF.bench.device, VPN_PROOF.device);
});
