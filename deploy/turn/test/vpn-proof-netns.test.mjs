/**
 * The namespace test of the exit (test/netns/vpn-proof-exit.sh) runs only in CI, as root on Linux.
 * What can be held here: its stand-in for the agent's NAT is the agent's own text
 * (citadel_vpn::ruleset), CI runs it with every fix in and with each fix out, and a control can
 * only pass when neither family comes back.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const script = readFileSync(new URL("./netns/vpn-proof-exit.sh", import.meta.url), "utf8");
const ruleset = readFileSync(new URL("../../../citadel-protocol/citadel_vpn/src/ruleset.rs", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../../../.github/workflows/validate.yml", import.meta.url), "utf8");

test("the stand-in for the agent's NAT is citadel_vpn::ruleset's postrouting chain, line for line", () => {
  // With `masquerade_ports = "any"` each pool gets one line: `{from} masquerade`, where `from` is
  // written once for both families.
  const head = ruleset.match(/"  chain postrouting \{\{\\n    type nat hook postrouting priority 100;"/)?.[0];
  const families = /let pools = \[\("ip", rules\.v4_pool\), \("ip6", rules\.v6_prefix\)\];/.test(ruleset);
  const from = /"\{family\} saddr \{\}\/\{\} oifname \\"\{uplink\}\\""/.test(ruleset);
  const plain = /writeln!\(w, "    \{from\} masquerade"\)/.test(ruleset);
  for (const ok of [head, families, from, plain]) assert.ok(ok, "ruleset.rs no longer writes the chain this test mirrors");
  const rust = [head, ...["ip", "ip6"].map((f) => `"    ${f} saddr {}/{} oifname \\"{uplink}\\" masquerade"`)];
  const asPrintf = (l) => l.slice(1, -1).replaceAll("\\n", "\n").replace("{{", "{").replace("{}/{}", "%s").replaceAll('\\"{uplink}\\"', '"%s"').replaceAll('\\"', '"');
  const standIn = script.match(/printf '(table inet %s \{\\n[^']*)'/)[1].replaceAll("\\n", "\n");
  for (const line of rust) assert.ok(standIn.includes(asPrintf(line)), `${asPrintf(line)}\n--- not in ---\n${standIn}`);
});

test("CI runs it with every fix in, then with the notrack skip out, then with the proof's range out", () => {
  const step = workflow.slice(workflow.indexOf("- name: The VPN proof's exit translates a high-port exchange"));
  assert.match(step, /for mode in pass untracked nat; do\n\s+sudo env "PATH=\$PATH" deploy\/turn\/test\/netns\/vpn-proof-exit\.sh "\$RUNNER_TEMP\/turn1\/nftables\.conf" "\$RUNNER_TEMP\/proof-turn1" "\$mode"/);
  assert.ok(workflow.indexOf("The VPN proof's rules load beside the relay's") < workflow.indexOf("The VPN proof's exit translates"), "after the step that renders the files");
});

test("it sends from a port coturn marks untracked to one above 49152, and each control must silence both families", () => {
  assert.match(script, /^PORT=50001 FROM=50000$/m);
  assert.ok(50001 >= 49152 && 50000 >= 49152);
  assert.match(script, /\[ "\$failed" = 0 \] \|\| fail/);
  assert.match(script, /\[ "\$ok" = 0 \] \|\| fail "with the \$MODE fix out/);
  assert.match(script, /nft delete rule inet turn untracked_in handle "\$handle"/);
  assert.match(script, /nft flush chain inet "\$TABLE" postrouting/);
  assert.match(script, /"\$port" -le "\$NAT_MAX"/);
});

test("each host's rules load in a namespace of its own, and every check there fails by name", () => {
  const step = workflow.slice(workflow.indexOf("- name: The VPN proof's rules load beside the relay's"), workflow.indexOf("- name: The VPN proof's exit translates"));
  // Both hosts' tables are called citadel_vpn_proof: in one namespace the second replaces the first.
  assert.match(step, /for id in turn1 turn2; do\n\s+ns="vpn-proof-\$id"/);
  assert.doesNotMatch(step, /netns add vpn-proof\n/);
  assert.doesNotMatch(step, /grep -c|\| grep/, "grep exits 1 on no match, which set -e turns into a silent stop");
  assert.match(step, /exit\) want_tagged=4 want_masq=2 ;; client\) want_tagged=1 want_masq=0/);
  assert.match(step, /must\(\) \{ "\$@" \|\| \{ echo "::error::failed/);
});

test("the veth standing in for the tunnel has its IPv6 neighbours pinned: the proof's input drop on the tunnel eats neighbour discovery", () => {
  // In production the tunnel is a TUN, which has no neighbours. The test's stand-in is a veth: its
  // IPv6 neighbour discovery is ICMPv6 to the host, which the proof's `iifname <tunnel> drop` input
  // chain drops (ARP is not inet, so IPv4 resolves), and no IPv6 datagram would ever leave the client.
  assert.match(script, /ip -n "\$CL" -6 neigh add "\$\{NET6\}1" lladdr "\$\(mac "\$EX" "\$DEVICE"\)" dev c0 nud permanent/);
  assert.match(script, /ip -n "\$EX" -6 neigh add "\$\{NET6\}2" lladdr "\$\(mac "\$CL" c0\)" dev "\$DEVICE" nud permanent/);
});

const direct = readFileSync(new URL("./netns/vpn-proof-direct.sh", import.meta.url), "utf8");

test("CI runs the direct leg with coturn's table as rendered, then with its established accept out", () => {
  const step = workflow.slice(workflow.indexOf("- name: The VPN proof's direct leg forms"));
  assert.match(step, /for mode in pass noestablished; do\n\s+sudo env "PATH=\$PATH" deploy\/turn\/test\/netns\/vpn-proof-direct\.sh "\$RUNNER_TEMP\/turn1\/nftables\.conf" "\$RUNNER_TEMP\/proof-turn1" "\$RUNNER_TEMP\/proof-turn2" "\$mode"/);
  assert.ok(workflow.indexOf("The VPN proof's rules load beside the relay's") < workflow.indexOf("The VPN proof's direct leg forms"), "after the step that renders the files");
});

test("the direct leg punches from the relays' ephemeral range, and its control must silence both families", () => {
  assert.match(direct, /PA=\$\(\(EPH_MIN \+ 101\)\) PB=\$\(\(EPH_MIN \+ 202\)\)/);
  assert.match(direct, /server\/sysctl\.conf/);
  assert.match(direct, /nft delete rule inet turn input handle "\$handle"/);
  assert.match(direct, /\[ "\$failed" = 0 \] \|\| fail/);
  assert.match(direct, /\[ "\$ok" = 0 \] \|\| fail "with the established accept out/);
  // Each host loads its own role's files, never the other's.
  assert.match(direct, /for pair in "\$EX \$EXIT_DIR" "\$CL \$CLIENT_DIR"; do/);
});

test("coturn's input chain accepts established replies ahead of its drops", () => {
  const conf = readFileSync(new URL("../render.mjs", import.meta.url), "utf8");
  const input = conf.slice(conf.indexOf("chain input {"), conf.indexOf("chain forward"));
  const established = input.indexOf("ct state established,related accept");
  assert.ok(established > 0, "no established/related accept in coturn's input chain");
  assert.ok(established < input.indexOf("ct state invalid drop"));
  assert.match(input, /policy drop;/);
});

