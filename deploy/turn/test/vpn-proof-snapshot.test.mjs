/** Steps 0 and 9: a host the proof left exactly as it found it compares equal; any leftover does not. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { cpuBusy, diffSnapshots, parseSnapshot } from "../vpn-proof-snapshot.mjs";

const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const snapshot = ({ forwarding, firewall = "table inet turn {\n  chain input {\n    udp dport 3478 counter packets 10 bytes 900 accept\n  }\n}", units = "coturn.service loaded active running" }) =>
  `### units\n${units}\n### firewall\n${firewall}\n### forwarding\n${forwarding}\n### proof-paths\n(end)\n`;

test("counters that moved are not a difference; a rule, unit or switch that changed is", () => {
  const before = snapshot({ forwarding: "net.ipv6.conf.all.forwarding = 0" });
  const later = before.replace("packets 10 bytes 900", "packets 99999 bytes 123456789");
  assert.deepEqual(diffSnapshots(before, later), []);
  const leftover = snapshot({ forwarding: "net.ipv6.conf.all.forwarding = 0", firewall: "table inet turn {\n  chain input {\n    udp dport 3478 counter packets 1 bytes 1 accept\n    udp dport 7600 accept comment \"citadel-vpn-proof\"\n  }\n}" });
  assert.deepEqual(diffSnapshots(before, leftover), [{ section: "firewall", sign: "+", line: '    udp dport 7600 accept comment "citadel-vpn-proof"' }]);
  const stopped = snapshot({ forwarding: "net.ipv6.conf.all.forwarding = 0", units: "coturn.service loaded inactive dead" });
  assert.equal(diffSnapshots(before, stopped).length, 2);
});

test("a duplicated line and a missing section are differences too", () => {
  const a = "### firewall\nx\n### forwarding\ny\n";
  assert.equal(diffSnapshots(a, "### firewall\nx\nx\n### forwarding\ny\n").length, 1);
  assert.deepEqual(diffSnapshots(a, "### firewall\nx\n"), [{ section: "forwarding", sign: "-", line: "(the whole section)" }]);
  assert.throws(() => parseSnapshot("stray\n### a\n"), /before the first section/);
  assert.throws(() => parseSnapshot(""), /no sections/);
});

/** The forwarding section as the sysctl script reads a fake /proc/sys, before and after a remove. */
function forwardingAfterRemove({ restoreAcceptRa }) {
  const root = mkdtempSync(join(tmpdir(), "vpn-proof-snap-"));
  made.push(root);
  const put = (key, value) => {
    mkdirSync(dirname(join(root, key)), { recursive: true });
    writeFileSync(join(root, key), `${value}\n`);
  };
  put("net/ipv4/ip_forward", 0);
  put("net/ipv6/conf/all/forwarding", 0);
  put("net/ipv6/conf/ens3/forwarding", 0);
  put("net/ipv6/conf/ens3/accept_ra", 1);
  const script = fileURLToPath(new URL("../server/vpn-proof-sysctl.sh", import.meta.url));
  const run = (...args) => {
    const r = spawnSync("bash", [script, root, "ens3", ...args], { encoding: "utf8", env: { ...process.env, DRY: "no" } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const before = run("show");
  run("record", join(root, "record"));
  run("set", "net/ipv6/conf/ens3/accept_ra", "2");
  run("set", "net/ipv6/conf/all/forwarding", "1");
  if (!restoreAcceptRa) {
    // A remove that forgets one switch: the record loses it, so nothing puts it back.
    const record = join(root, "record");
    const kept = spawnSync("grep", ["-v", "accept_ra", record], { encoding: "utf8" }).stdout;
    writeFileSync(record, kept);
  }
  run("restore", join(root, "record"));
  return [before, run("show")];
}

test("a remove that restores every switch leaves an empty difference", () => {
  const [before, after] = forwardingAfterRemove({ restoreAcceptRa: true });
  assert.deepEqual(diffSnapshots(snapshot({ forwarding: before }), snapshot({ forwarding: after })), []);
});

test("negative control: a remove that does not restore accept_ra fails the comparison, naming it", () => {
  const [before, after] = forwardingAfterRemove({ restoreAcceptRa: false });
  assert.deepEqual(diffSnapshots(snapshot({ forwarding: before }), snapshot({ forwarding: after })), [
    { section: "forwarding", sign: "-", line: "net/ipv6/conf/ens3/accept_ra 1" },
    { section: "forwarding", sign: "+", line: "net/ipv6/conf/ens3/accept_ra 2" },
  ]);
});

test("the relay's CPU from two readings of /proc/stat, against the 70% stop line", () => {
  const a = "cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 1 2 3 4\n";
  const b = "cpu  250 0 150 900 0 0 0 0 0 0\n";
  assert.equal(cpuBusy(a, b), (100 * 200) / 300);
  assert.ok(cpuBusy(a, b) < 70);
  assert.ok(cpuBusy(a, "cpu  900 0 100 820 0 0 0 0 0 0\n") > 70);
  assert.throws(() => cpuBusy(a, a), /same instant/);
  assert.throws(() => cpuBusy("nope", b), /not \/proc\/stat/);
});

test("a route the client's tunnel left, or a changed resolver, is a difference; a router advertisement's expiry is not", () => {
  const routes = (extra = "", expires = "1799sec") =>
    `### routes\ndefault via 192.0.2.1 dev ens3 proto static\ndefault via fe80::1 dev ens3 proto ra metric 1024 expires ${expires} hoplimit 64 pref medium\n${extra}### dns\nnameserver 127.0.0.53\n`;
  assert.deepEqual(diffSnapshots(routes(), routes("", "1234sec")), []);
  assert.deepEqual(diffSnapshots(routes(), routes("9.9.9.9 dev tun0 scope link\n")), [{ section: "routes", sign: "+", line: "9.9.9.9 dev tun0 scope link" }]);
  assert.equal(diffSnapshots(routes(), routes().replace("127.0.0.53", "9.9.9.9")).length, 2);
});
