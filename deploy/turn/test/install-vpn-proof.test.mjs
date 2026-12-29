/**
 * install-vpn-proof.sh on a stub host (stub-host.mjs): a dry run shows every file with its
 * difference, every command and every switch it would record and change, in the order the plan
 * requires, and changes nothing; it refuses an unpinned or wrong binary; and it never names a
 * service of the relay's.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeProcSys } from "./vpn-proof-fixture.mjs";
import { CLIENT_SCRIPT, inOrder, made, run, said, SCRIPT, staged } from "./vpn-proof-stage.mjs";
import { stubHost } from "./stub-host.mjs";

test("the exit's dry run: every file, command and switch, table before accepts, guard before the switch; nothing changes", () => {
  const host = stubHost();
  made.push(host.bin);
  const { dir, procSys } = staged("turn1");
  const r = run(dir, host, false, "install", "--dry-run");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const out = r.stdout;
  for (const said of [
    "would update /etc/citadel-vpn-proof/vpn-proof.toml",
    "+bandwidth_kbps_total = 300000",
    "would update /etc/systemd/system/citadel-vpn-proof.service",
    "+CPUQuota=150%",
    "would install /etc/citadel-vpn-proof/password from setup.sh (withheld)",
    "would run: useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin citadel-vpn-proof",
    "  net/ipv6/conf/ens3/accept_ra 1",
    "  net/ipv4/conf/ens3/forwarding 0",
  ]) assert.ok(out.includes(said), `${said}\n---\n${out}`);
  inOrder(out,
    "would record, in",
    "would run: systemd-run --quiet --collect --unit=citadel-vpn-proof-drop --on-active=10min",
    "would run: nft --file vpn-proof.nft",
    "would run: nft --file vpn-proof-turn.nft",
    "would run: nft --file vpn-proof-v6-guard.nft",
    "would set net/ipv6/conf/ens3/accept_ra: 1 -> 2",
    "would set net/ipv6/conf/all/forwarding: 0 -> 1",
    "would run: systemctl restart citadel-vpn-proof");
  assert.deepEqual(host.mutations(), []);
  assert.equal(readFileSync(join(procSys, "net/ipv6/conf/all/forwarding"), "utf8"), "0\n");
});

test("where the kernel forwards IPv6 per device, the dry run changes no host-wide switch", () => {
  const host = stubHost();
  made.push(host.bin);
  const r = run(staged("turn1", { procSys: fakeProcSys({ forceForwarding: true }) }).dir, host, false, "install", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(said(r.stdout), /forwards IPv6 per device/);
  assert.doesNotMatch(said(r.stdout), /would set|nft --file vpn-proof-v6-guard/);
});

test("an unpinned or a different binary is refused before anything, even in a dry run", () => {
  for (const [pin, why] of [["unpinned", /pins no sha256 \(unpinned\)/], ["wrong", /not the pinned 0{64}/]]) {
    const host = stubHost();
    made.push(host.bin);
    const r = run(staged("turn1", { pin }).dir, host, false, "install", "--dry-run");
    assert.equal(r.status, 1, pin);
    assert.match(r.stderr, why);
    assert.doesNotMatch(r.stdout, /would/);
  }
});

test("the remove's dry run: stop, accepts out by handle, then the tables and device, then every switch back", () => {
  const host = stubHost();
  made.push(host.bin);
  const procSys = fakeProcSys({ allForwarding: "1" });
  writeFileSync(join(procSys, "net/ipv6/conf/ens3/accept_ra"), "2\n");
  const record = "net/ipv6/conf/all/forwarding 0\nnet/ipv6/conf/ens3/accept_ra 1\n";
  const { dir, state } = staged("turn1", { procSys, record });
  const r = run(dir, host, true, "remove", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  inOrder(r.stdout,
    "would run: systemctl stop citadel-vpn-proof",
    "would run: nft delete rule inet turn input handle 41",
    "would run: nft delete table inet citadel_vpn_proof",
    "would run: nft delete table inet citadel_vpn",
    "would run: nft delete table inet citadel_vpn_v6",
    "would run: ip link delete dev cvpnproof0",
    "would set net/ipv6/conf/all/forwarding: 1 -> 0",
    "would set net/ipv6/conf/ens3/accept_ra: 2 -> 1",
    "would run: userdel citadel-vpn-proof",
    `would run: rm -rf ${state}`);
  assert.doesNotMatch(r.stdout, /handle 3\b/, "only the proof's own rules");
  assert.deepEqual(host.mutations(), []);
});

test("it never names a service, timer or file of the relay's, and never flushes a ruleset", () => {
  // Its commands: no comments, no messages.
  const code = [SCRIPT, CLIENT_SCRIPT].join("\n").split("\n")
    .filter((l) => !/^\s*(#|say |echo |fail )/.test(l))
    .map((l) => l.replace(/\|\| fail ".*"$/, ""))
    .join("\n");
  for (const name of ["coturn", "wt-edge", "turn-watchdog", "turn-usage", "wt-status", "wt-cert", "citadel-firewall-drop", "flush", "/etc/nftables.conf", "sysctl.d", "sysctl --system", "networkctl", "netplan"]) {
    assert.ok(!code.includes(name), name);
  }
  assert.ok([...code.matchAll(/inet turn/g)].length > 0);
  for (const m of code.matchAll(/nft[^\n]*inet turn[^\n]*/g)) assert.match(m[0], /list|delete rule inet turn "\$chain" handle/, m[0]);
});
