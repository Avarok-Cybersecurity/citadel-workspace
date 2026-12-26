/**
 * What of full-tunnel.sh can be checked without root: the verdict's rules, that the script and
 * verdict.mjs name the same cases, that the server's shipped configuration still has the lines
 * the test sets, and that the network's own services answer as the agents need.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CASES, judge, readResults } from "./verdict.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const read = (name) => readFileSync(join(here, name), "utf8");
const all = (mode, change = {}) => new Map(CASES[mode].map((name) => [name, { result: change[name] ?? "pass", seen: "x" }]));
const red = (mode, results) => judge(mode, results).filter((v) => v.red).map((v) => `${v.label} ${v.name}`);

test("with nothing tolerated, any failure, an unproven, a waiting, a missing and an unknown one are red", () => {
  for (const mode of ["split", "full"]) {
    assert.deepEqual(red(mode, all(mode)), []);
    for (const name of CASES[mode]) {
      assert.deepEqual(red(mode, all(mode, { [name]: "fail" })), [`FAIL ${name}`]);
      assert.deepEqual(red(mode, all(mode, { [name]: "waiting" })), [`WAITING, not tested ${name}`]);
      assert.deepEqual(red(mode, all(mode, { [name]: "unproven" })), [`PROVES NOTHING YET ${name}`]);
      const missing = all(mode);
      missing.delete(name);
      assert.deepEqual(red(mode, missing), [`NOT REPORTED ${name}`]);
    }
    assert.deepEqual(red(mode, all(mode).set("other", { result: "pass", seen: "" })), ["UNKNOWN other"]);
  }
  assert.throws(() => readResults("a\tskipped\t\n"), /not a result/);
  assert.throws(() => readResults("a\tpass\t\na\tpass\t\n"), /twice/);
});

test("the script reports exactly the cases verdict.mjs names", () => {
  const script = read("full-tunnel.sh") + read("relay-case.sh") + read("blocked-cases.sh");
  const named = new Set([...script.matchAll(/(?:result|reads_target|blocked_state|name=)\s*([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)].map((m) => m[1]));
  assert.deepEqual([...named].sort(), [...new Set([...CASES.split, ...CASES.full])].sort());
});

test("the shipped server configuration has the lines the test sets", () => {
  const toml = readFileSync(join(here, "../../../docker/workspace-server/kernel.toml"), "utf8");
  for (const line of [/^canonical_domain = /m, /^stun_servers = /m, /^oprf_seed_file = "\/data\/server\/sign-in\/oprf-seed"$/m, /^server_key_file = "\/data\/server\/identity\/server-key"$/m]) assert.match(toml, line);
});

test("agents and the server are given as many STUN servers as they take, whatever else the network answers on", () => {
  const taken = Number(/STUN_SERVER_COUNT: usize = (\d+);/.exec(readFileSync(join(here, "../../../citadel-internal-service/citadel-internal-service/src/stun.rs"), "utf8"))[1]);
  const listed = spawnSync("bash", ["-euc", 'v4() { echo 11.22.3.2; }; SERVER_NAME=s; STUN_PORTS=(1 2 3 4 5); . "$0"; stun_list', join(here, "nodes.sh")], { encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.trim().split("\n").length, taken);
});

async function served(args, use) {
  const dir = mkdtempSync(join(tmpdir(), "cvft-"));
  const log = join(dir, "log");
  const child = spawn("python3", [join(here, "net.py"), "serve", log, ...args], { stdio: "inherit" });
  try {
    for (let n = 0; n < 100; n += 1) {
      try { if (readFileSync(log, "utf8") !== "") break; } catch { /* not written yet */ }
      await new Promise((r) => setTimeout(r, 50));
    }
    return await use(log);
  } finally {
    child.kill();
    rmSync(dir, { recursive: true });
  }
}
const exchange = (port, bytes) => new Promise((resolve, reject) => {
  const socket = createSocket("udp4");
  const timer = setTimeout(() => { socket.close(); reject(new Error("no answer")); }, 3000);
  socket.once("message", (m) => { clearTimeout(timer); const from = socket.address().port; socket.close(); resolve({ m, from }); });
  socket.send(bytes, port, "127.0.0.1");
});
const query = (name, type) => Buffer.concat([
  Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0, 0, type, 0, 1])]);

test("the resolver, STUN, echo and page answer, and the resolver's log names what was asked", async () => {
  await served(["--dns", "25353", "--name", "server.citadel.test=11.22.3.2", "--name", "site.citadel.test=11.22.5.2,2a0d:7600:7605::2", "--stun=23478", "--echo", "27007", "--web", "28080"], async (log) => {
    const a = (await exchange(25353, query("server.citadel.test", 1))).m;
    assert.deepEqual([a[3] & 15, a[7], [...a.subarray(-4)]], [0, 1, [11, 22, 3, 2]]);
    const six = (await exchange(25353, query("server.citadel.test", 28))).m;
    assert.deepEqual([six[3] & 15, six[7]], [0, 0]);
    const site = (await exchange(25353, query("site.citadel.test", 28))).m;
    assert.deepEqual([site[7], site.subarray(-16).toString("hex")], [1, "2a0d7600760500000000000000000002"]);
    assert.equal((await exchange(25353, query("other.example", 1))).m[3] & 15, 3);
    assert.match(readFileSync(log, "utf8"), /port 25353 from \S+ \d+ other\.example\n/);

    const request = Buffer.concat([Buffer.from([0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]), Buffer.alloc(12, 7)]);
    const { m, from } = await exchange(23478, request);
    assert.equal(m.readUInt16BE(0), 0x0101);
    assert.equal(m.readUInt16BE(26) ^ 0x2112, from);
    assert.equal((m.readUInt32BE(28) ^ 0x2112a442) >>> 0, 0x7f000001);

    assert.match(await (await fetch("http://127.0.0.1:28080/")).text(), /^saw (::ffff:)?127\.0\.0\.1\n$/);

    const asked = (port) => spawnSync("python3", [join(here, "net.py"), "ask", "127.0.0.1", String(port), "2", "0"], { encoding: "utf8" });
    assert.match(asked(27007).stdout, /answered 2 of 2; the target saw (::ffff:)?127\.0\.0\.1/);
    assert.equal(asked(27009).status, 1);
  });
});

test("a question to the old resolver is counted for the program that asked it, on the client's machine, after the tunnel came up", () => {
  const dir = mkdtempSync(join(tmpdir(), "cvft-"));
  const log = join(dir, "log");
  writeFileSync(log, ["serving", "100.100 port 53 from ::ffff:11.22.1.2 5000 before.test", "200.300 port 53 from ::ffff:11.22.1.2 5001 agent.test", "200.400 port 53 from ::ffff:11.22.1.2 6001 person.test",
    "200.500 port 53 from ::ffff:11.22.1.2 5002 server.test", "200.600 port 53 from ::ffff:11.22.4.2 6001 third.test", "200.700 port 53 from ::ffff:11.22.1.2 6002 ", "200.800 port 3478 from ::ffff:11.22.1.2 6003 "].join("\n") + "\n");
  const functions = /^names_asked\(\) \{[\s\S]*?^\}$/m.exec(read("hosts.sh"))[0] + "\n" + /^lines_before\(\).*$/m.exec(read("hosts.sh"))[0];
  const asked = (whose) => spawnSync("bash", ["-euc", `${functions}\nnames_asked "$(lines_before 200.200 "$0")" "$1" "$0" 11.22.1.2 "5000 5001 5002"`, log, whose], { encoding: "utf8" });
  try {
    assert.equal(asked("agent").stdout, "agent.test\nserver.test\n");
    assert.equal(asked("others").stdout, "person.test\n(not a question)\n");
  } finally { rmSync(dir, { recursive: true }); }
});

test("a blocked state passes only with the block there, nothing left, and both the counters and the agent proved working", () => {
  const judge = /^judge_block\(\) \{[\s\S]*?^\}$/m.exec(read("blocked-cases.sh"))[0];
  const of = (...args) => spawnSync("bash", ["-euc", `${judge}\njudge_block "$@"`, "judge", ...args], { encoding: "utf8" }).stdout.trim();
  assert.equal(of("yes", "0", "0", "yes", "yes"), "pass");
  for (const bad of [["no", "0", "0"], ["yes", "1", "0"], ["yes", "0", "1"]]) assert.equal(of(...bad, "yes", "yes"), "fail");
  for (const blind of [["no", "yes"], ["yes", "no"]]) assert.equal(of("yes", "0", "0", ...blind), "unproven");
});
