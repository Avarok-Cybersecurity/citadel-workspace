/** `look` refuses a proof whose networks a host already has: its unattended client would wait for ever. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { VPN_PROOF } from "../limits.mjs";
import { networksOf, overlaps, proofNetworks } from "../vpn-proof-overlap.mjs";
import { TARGETS } from "./vpn-proof-fixture.mjs";

const HOST = `1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever
2: ens3    inet 192.0.2.12/32 metric 100 scope global dynamic ens3\\       valid_lft 80000sec
2: ens3    inet6 2001:db8:5:300::12/56 scope global \\       valid_lft forever
2: ens3    inet6 fe80::1/64 scope link \\       valid_lft forever
===
default via 192.0.2.1 dev ens3 proto dhcp src 192.0.2.12 metric 100
192.0.2.1 dev ens3 proto dhcp scope link src 192.0.2.12 metric 100
local 127.0.0.0/8 dev lo table local proto kernel scope host src 127.0.0.1
broadcast 127.255.255.255 dev lo table local proto kernel scope link src 127.0.0.1
default via 2001:db8:5:300::1 dev ens3 metric 1024 pref medium
2001:db8:5:300::/56 dev ens3 proto kernel metric 256 pref medium
multicast ff00::/8 dev ens3 table local proto kernel metric 256 pref medium
`;
const check = (host) => overlaps(proofNetworks(TARGETS), networksOf(host));

test("a host whose networks are none of the proof's passes, its default routes counting as none", () => {
  assert.deepEqual(check(HOST), []);
  assert.ok(networksOf(HOST).includes("192.0.2.1/32") && !networksOf(HOST).some((n) => n.endsWith("/0")));
});

test("an address or a route of any table, either family, wider or narrower than the proof's, is an overlap", () => {
  for (const [line, ours, theirs] of [
    ["10.77.0.0/16 dev ens4 table 200 scope link", VPN_PROOF.v4Pool, "10.77.0.0/16"],
    ["10.77.0.9 via 192.0.2.1 dev ens3", VPN_PROOF.v4Pool, "10.77.0.9/32"],
    ["unreachable 10.0.0.0/8 metric 5", VPN_PROOF.v4Pool, "10.0.0.0/8"],
    ["fd43:7661::/32 dev ens4 metric 256", VPN_PROOF.v6Prefix, "fd43:7661::/32"],
    ["149.112.112.0/24 via 192.0.2.1 dev ens3", "149.112.112.112/32", "149.112.112.0/24"],
  ]) assert.ok(check(`${HOST}${line}\n`).some(([p, h]) => p === ours && h === theirs), line);
  const addressed = HOST.replace("===", `3: ens4    inet 10.97.0.8/20 brd 10.97.15.255 scope global ens4\n===`);
  assert.ok(check(addressed).some(([p]) => p === `${VPN_PROOF.bench.subnet}.0/24`), "a private network's address");
});

test("a host that was not read is a failure, never no overlap; the command says which overlap and exits 1", () => {
  for (const text of ["", "===\n", HOST.replace("===\n", ""), HOST.slice(0, HOST.indexOf("===") + 4)]) assert.throws(() => networksOf(text));
  const tool = fileURLToPath(new URL("../vpn-proof-overlap.mjs", import.meta.url));
  const run = (input) => spawnSync(process.execPath, [tool, "turn2", TARGETS], { input, encoding: "utf8" });
  assert.equal(run(HOST).status, 0);
  const bad = run(`${HOST}10.77.0.0/16 dev ens4\n`);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /turn2: the proof's 10\.77\.0\.0\/24 overlaps the host's own 10\.77\.0\.0\/16/);
  assert.notEqual(run("").status, 0);
});
