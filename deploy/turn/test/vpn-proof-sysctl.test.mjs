/**
 * server/vpn-proof-sysctl.sh against a /proc/sys laid out in a directory: what it decides, what it
 * records, and that a remove puts every switch back exactly, in both families, accept_ra included.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { fakeProcSys } from "./vpn-proof-fixture.mjs";

const SCRIPT = fileURLToPath(new URL("../server/vpn-proof-sysctl.sh", import.meta.url));
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function host(options) {
  const dir = fakeProcSys(options);
  made.push(dir);
  return dir;
}

const run = (root, dry, ...args) => spawnSync("bash", [SCRIPT, root, "ens3", ...args], { encoding: "utf8", env: { ...process.env, DRY: dry ? "yes" : "no" } });
const ok = (r) => {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const read = (root, key) => readFileSync(join(root, key), "utf8").trim();

test("IPv6 forwarding: per device where the kernel can, host-wide only where it cannot", () => {
  assert.equal(ok(run(host({ forceForwarding: true }), false, "decide")).trim(), "per-device");
  assert.equal(ok(run(host(), false, "decide")).trim(), "host-wide");
  assert.equal(ok(run(host({ allForwarding: "1" }), false, "decide")).trim(), "already");
  assert.equal(ok(run(host({ v6: false }), false, "decide")).trim(), "no-ipv6");
});

test("the record holds every forwarding and RA switch with its value, is made once, and a dry run writes none", () => {
  const root = host();
  const file = join(root, "record");
  const dry = ok(run(root, true, "record", file));
  assert.match(dry, /^would record/);
  assert.match(dry, /^ {2}net\/ipv6\/conf\/ens3\/accept_ra 1$/m);
  assert.throws(() => readFileSync(file));
  ok(run(root, false, "record", file));
  const record = readFileSync(file, "utf8");
  for (const line of ["net/ipv4/ip_forward 0", "net/ipv4/conf/ens3/forwarding 0", "net/ipv6/conf/all/forwarding 0", "net/ipv6/conf/ens3/accept_ra 1", "net/ipv6/conf/lo/accept_ra 0"]) {
    assert.ok(record.split("\n").includes(line), line);
  }
  writeFileSync(join(root, "net/ipv6/conf/all/forwarding"), "1\n");
  assert.match(ok(run(root, false, "record", file)), /^kept the record/);
  assert.equal(readFileSync(file, "utf8"), record, "a second install never overwrites what was found first");
});

test("install then remove: every switch reads what was recorded, in both families, accept_ra included", () => {
  const root = host();
  const file = join(root, "record");
  const before = ok(run(root, false, "show"));
  ok(run(root, false, "record", file));
  // What the install and the running exit change.
  ok(run(root, false, "set", "net/ipv6/conf/ens3/accept_ra", "2"));
  ok(run(root, false, "set", "net/ipv6/conf/all/forwarding", "1"));
  for (const key of ["net/ipv4/conf/ens3/forwarding", "net/ipv6/conf/ens3/forwarding", "net/ipv6/conf/default/forwarding"]) writeFileSync(join(root, key), "1\n");
  // The proof's device, which a remove takes away before restoring.
  mkdirSync(join(root, "net/ipv4/conf/cvpnproof0"), { recursive: true });
  writeFileSync(join(root, "net/ipv4/conf/cvpnproof0/forwarding"), "1\n");
  rmSync(join(root, "net/ipv4/conf/cvpnproof0"), { recursive: true });
  const dry = ok(run(root, true, "restore", file));
  assert.match(dry, /^would set net\/ipv6\/conf\/all\/forwarding: 1 -> 0$/m);
  assert.equal(read(root, "net/ipv6/conf/all/forwarding"), "1", "a dry run writes nothing");
  const out = ok(run(root, false, "restore", file));
  assert.ok(out.indexOf("net/ipv6/conf/all/forwarding") < out.indexOf("net/ipv6/conf/ens3/forwarding"), "the host-wide switch first");
  assert.ok(out.indexOf("net/ipv6/conf/ens3/forwarding") < out.indexOf("accept_ra"), "accept_ra last");
  assert.equal(ok(run(root, false, "show")), before);
  assert.match(out, /every recorded switch reads its recorded value/);
});

test("a restore that cannot put a switch back fails, naming it", () => {
  const root = host();
  const file = join(root, "record");
  ok(run(root, false, "record", file));
  writeFileSync(file, readFileSync(file, "utf8").replace("net/ipv6/conf/ens3/accept_ra 1", "net/ipv6/conf/ens3/accept_ra x"));
  const r = run(root, false, "restore", file);
  assert.notEqual(r.status, 0);
  assert.equal(run(host(), false, "restore", join(root, "missing")).status, 1);
});

test("a key or value outside the forwarding switches is refused", () => {
  const root = host();
  for (const [key, value] of [["../../etc/passwd", "1"], ["kernel/sysrq", "1"], ["net/ipv6/conf/all/forwarding", "1; rm"]]) {
    assert.equal(run(root, false, "set", key, value).status, 2, key);
  }
  assert.equal(spawnSync("bash", [SCRIPT, root, "ens3\"", "show"], { env: { ...process.env, DRY: "no" } }).status, 2);
});
