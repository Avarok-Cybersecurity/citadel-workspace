/** Whether the VPN proof's two relays can form the agents' direct path: one end's script for real over loopback, and the verdict with ssh stood in for (a real one needs the relays). */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const path = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const { servers } = JSON.parse(readFileSync(path("inventory.json"), "utf8"));
// Two addresses of this machine: both ends use one port, so they cannot share an address.
const other = process.platform === "linux" ? "127.0.0.2" : Object.values(networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal)?.address;

const end = (own, peer, token, seconds = 6) =>
  new Promise((done) => {
    const child = spawn("python3", [path("server/vpn-proof-path.py"), own, peer, "23917", token, String(seconds)]);
    let said = "";
    child.stdout.on("data", (d) => (said += d));
    child.stderr.on("data", (d) => (said += d));
    child.on("close", (code) => done({ code, said: said.trim() }));
  });

test("both ends sending hear each other; one alone, or a stranger's token, does not pass", { skip: !other }, async () => {
  const late = new Promise((r) => setTimeout(r, 1000)).then(() => end(other, "127.0.0.1", "t1"));
  assert.deepEqual(await Promise.all([end("127.0.0.1", other, "t1"), late]), Array(2).fill({ code: 0, said: "both ways" }), "a second apart");
  const nothing = { code: 1, said: "hears nothing from the peer" };
  assert.deepEqual(await end("127.0.0.1", other, "t2", 1), nothing);
  assert.deepEqual(await Promise.all([end("127.0.0.1", other, "t3", 1), end(other, "127.0.0.1", "t4", 1)]), [nothing, nothing]);
});

/** `says(id, family)`: [exit code, output] of that host's end. */
function verdict(says) {
  const bin = mkdtempSync(join(tmpdir(), "vpn-proof-path-"));
  const arms = servers.flatMap((s) => ["ipv6", "ipv4"].map((f) => [`*@${s.ipv4}*"python3 - ${s[f]} "*`, says(s.id, f)]));
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\ncat > /dev/null\necho "$*" >> '${bin}/asked'\ncase "$*" in\n${arms.map(([p, [code, out]]) => `${p}) echo '${out}'; exit ${code} ;;`).join("\n")}\nesac\nexit 99\n`, { mode: 0o755 });
  const r = spawnSync("bash", [path("vpn-proof-path.sh")], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const asked = readFileSync(join(bin, "asked"), "utf8").trim().split("\n");
  rmSync(bin, { recursive: true, force: true });
  return { ...r, asked };
}
const good = [0, "both ways"];
const bad = [1, "hears nothing from the peer"];

test("both families open: it says so; each pair shares a port of the system's own range", () => {
  const r = verdict(() => good);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ipv4: turn1 and turn2 reach .*\nipv6: turn1 and turn2 reach .*\n$/);
  const args = r.asked.map((l) => l.split("python3 - ")[1].split(" "));
  for (const pair of [args.slice(0, 2), args.slice(2)]) {
    assert.deepEqual(pair[0].slice(2), pair[1].slice(2), "one port and token for both ends");
    assert.deepEqual(pair[0].slice(0, 2), pair[1].slice(0, 2).reverse());
    assert.ok(Number(pair[0][2]) >= 10240 && Number(pair[0][2]) <= 49151);
  }
});

test("IPv4 blocked at either end fails, by name; IPv6 alone is reported and passes", () => {
  for (const id of ["turn1", "turn2"]) {
    const r = verdict((host, family) => (host === id && family === "ipv4" ? bad : good));
    assert.equal(r.status, 1, id);
    assert.match(r.stdout, new RegExp(`ipv4: BLOCKED: .*${id} hears nothing`));
    assert.match(r.stderr, /cannot form their direct path/);
  }
  const six = verdict((_, family) => (family === "ipv6" ? bad : good));
  assert.equal(six.status, 0);
  assert.match(six.stdout, /ipv6: BLOCKED/);
});

test("look asks it before anything else, and stops when it fails", () => {
  const run = readFileSync(path("vpn-proof-run.sh"), "utf8");
  const look = run.slice(run.indexOf("\n  look)"), run.indexOf("\n  begin)"));
  assert.ok(look.indexOf("./vpn-proof-path.sh") > 0 && look.indexOf("./vpn-proof-path.sh") < look.indexOf("./setup.sh"));
  assert.match(run, /set -euo pipefail/, "so the pipe into tee keeps its status");
});
