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
  for (const mode of Object.keys(CASES)) {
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
  const questions = [...read("nodes.sh").matchAll(/^  result ([a-z][a-z0-9-]+) /gm)].map((m) => m[1]);
  const asksAbout = (name) => (/^says_questions /m.test(read(name)) ? questions : []);
  const script = ["full-tunnel.sh", "relay-case.sh", "blocked-cases.sh"].map(read).join("");
  const named = new Set([...script.matchAll(/(?:result|reads_target|blocked_state|exit_goes_under \S+|name=)\s*([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)].map((m) => m[1]));
  assert.deepEqual([...named, ...asksAbout("full-tunnel.sh")].sort(), [...new Set([...CASES.split, ...CASES.full])].sort());

  const own = [...read("own-traffic.sh").matchAll(/^result ([a-z][a-z0-9-]+)/gm)].map((m) => m[1]);
  assert.deepEqual([...own, ...asksAbout("own-traffic.sh")].sort(), [...CASES.included].sort());

  const server = [...read("own-server-cases.sh").matchAll(/^  result ([a-z][a-z0-9-]+) /gm)].map((m) => m[1]);
  assert.deepEqual(server.sort(), [...CASES["own-server"]].sort());
  const records = [...read("records-cases.sh").matchAll(/^  result ([a-z][a-z0-9-]+) /gm), ...read("own-server.sh").matchAll(/^  goes_on_after ([a-z][a-z0-9-]+)$/gm)].map((m) => m[1]);
  assert.deepEqual(records.sort(), CASES["own-server-records"].filter((name) => !server.includes(name)).sort());

  const lent = [...read("lent-cases.sh").matchAll(/^ *result ([a-z][a-z0-9-]+) /gm)].map((m) => m[1]);
  assert.deepEqual(lent.sort(), [...CASES.lent].sort());

  const carrier = [...read("carrier-cases.sh").matchAll(/^ *(?:result|is_refused) ([a-z][a-z0-9-]+)/gm)].map((m) => m[1]);
  assert.deepEqual(carrier.sort(), [...CASES.carrier].sort());

  // Those of the restarted agent end with how its client was started.
  const restarts = [...read("restarted-cases.sh").matchAll(/(?:result|name=) ?"?([a-z][a-z0-9-]*[a-z0-9])(-\$\(by "\$host"\))?"?[ ;\n]/g)];
  const reported = restarts.flatMap(([whole, name, by]) => (by || whole.startsWith("name=") ? [`${name}-with-a-start-up-file`, `${name}-from-the-page`] : [name]));
  assert.deepEqual([...new Set(reported)].sort(), [...CASES.restarts].sort());
});

test("the restarted agent's scripts use no function that only full-tunnel.sh defines", () => {
  const defined = (...names) => names.flatMap((name) => [...read(name).matchAll(/^([a-z_]+)\(\)/gm)].map((m) => m[1]));
  const reached = defined("own-traffic.sh", "lab.sh", "hosts.sh", "nodes.sh", "blocked-cases.sh", "restarted-agent.sh", "restarted-cases.sh");
  const elsewhere = defined("full-tunnel.sh", "relay-case.sh").filter((name) => !reached.includes(name));
  assert.ok(elsewhere.includes("through_tunnel"));
  const code = ["restarted-agent.sh", "restarted-cases.sh", "own-traffic.sh"].map(read).join("").replace(/^\s*#.*$/gm, "");
  assert.deepEqual(elsewhere.filter((name) => new RegExp(`(^|[;&|({!]|\\b(?:if|then|do|else|within "?[$\\w]+"?|yes_if)) *${name}\\b`, "m").test(code)), []);
});

test("the lent line's scripts use no function that only another script defines", () => {
  const defined = (name) => [...read(name).matchAll(/^([a-z_0-9]+)\(\)/gm)].map((m) => m[1]);
  const own = ["lent-line.sh", "lent-cases.sh", "homes.sh"];
  const reached = [...own, "lab.sh", "hosts.sh", "nodes.sh"].flatMap(defined);
  const elsewhere = ["full-tunnel.sh", "relay-case.sh", "blocked-cases.sh", "restarted-cases.sh", "own-traffic.sh"].flatMap(defined).filter((name) => !reached.includes(name));
  assert.ok(elsewhere.includes("through_tunnel"));
  const code = own.map(read).join("").replace(/^\s*#.*$/gm, "");
  assert.deepEqual(elsewhere.filter((name) => new RegExp(`(^|[;&|({!]|\\b(?:if|then|do|else|within "?[$\\w]+"?|yes_if)) *${name}\\b`, "m").test(code)), []);
});

test("every host has addresses of its own, and its router's on the same network, past the ninth too", () => {
  const { stdout } = spawnSync("bash", ["-euc", `. <(grep -E '^(v4|v6|router_v6)\\(\\)' "$0"); declare -A NET=([A]=1 [G]=10); for h in A G; do v4 $h; v6 $h; router_v6 $h; done`, join(here, "hosts.sh")], { encoding: "utf8" });
  assert.deepEqual(stdout.trim().split("\n"), ["11.22.1.2", "2a0d:7600:7601::2", "2a0d:7600:7601::1", "11.22.10.2", "2a0d:7600:760a::2", "2a0d:7600:760a::1"]);
  assert.doesNotMatch(read("hosts.sh").replace(/^(v6|router_v6)\(\).*$/gm, ""), /2a0d:7600:760/);
});

test("the carrier's scripts use no function that only another script defines", () => {
  const defined = (name) => [...read(name).matchAll(/^([a-z_0-9]+)\(\)/gm)].map((m) => m[1]);
  const own = ["carrier-line.sh", "carrier-cases.sh", "carrier.sh"];
  const reached = [...own, "lent-cases.sh", "homes.sh", "lab.sh", "hosts.sh", "nodes.sh"].flatMap(defined);
  const elsewhere = ["full-tunnel.sh", "relay-case.sh", "blocked-cases.sh", "restarted-cases.sh", "own-traffic.sh", "own-server-cases.sh"].flatMap(defined).filter((name) => !reached.includes(name));
  assert.ok(elsewhere.includes("through_tunnel"));
  const code = own.map(read).join("").replace(/^\s*#.*$/gm, "");
  assert.deepEqual(elsewhere.filter((name) => new RegExp(`(^|[;&|({!]|\\b(?:if|then|do|else|within "?[$\\w]+"?|yes_if)) *${name}\\b`, "m").test(code)), []);
});

test("one socket is told how each server sees it, and only a reason the page can say is a refusal", async () => {
  await served(["--stun=23578", "--stun=23579"], () => {
    const { stdout } = spawnSync("python3", [join(here, "net.py"), "mapped", "127.0.0.1", "23578", "23579"], { encoding: "utf8" });
    assert.match(stdout, /^127\.0\.0\.1:(\d+)\n127\.0\.0\.1:\1\n$/);
  });
  const says = /^says_why\(\) \{[\s\S]*?^\}$/m.exec(read("carrier-cases.sh"))[0];
  const of = (state) => spawnSync("bash", ["-euc", `${says}\nsays_why "$1"`, "judge", state]).status;
  assert.deepEqual(['{"Stopped": "RelayRuleClosed"}', '{"Reconnecting": {"attempt": 1, "next_try_ms": 5000, "because": "RelayMayNotCarry"}}'].map(of), [0, 0]);
  for (const state of ["Connecting", "Connected", "unknown", '{"Reconnecting": {"attempt": 9, "next_try_ms": 5000, "because": null}}']) assert.equal(of(state), 1, state);
});

test("the own server's scripts use no function that only another script defines", () => {
  const defined = (name) => [...read(name).matchAll(/^([a-z_0-9]+)\(\)/gm)].map((m) => m[1]);
  const own = ["own-server.sh", "own-server-cases.sh", "records-cases.sh"];
  const reached = [...own, "lab.sh", "hosts.sh", "nodes.sh"].flatMap(defined);
  const elsewhere = ["full-tunnel.sh", "relay-case.sh", "blocked-cases.sh", "restarted-cases.sh", "own-traffic.sh"].flatMap(defined).filter((name) => !reached.includes(name));
  assert.ok(elsewhere.includes("through_tunnel"));
  const code = own.map(read).join("").replace(/^\s*#.*$/gm, "");
  assert.deepEqual(elsewhere.filter((name) => new RegExp(`(^|[;&|({!]|\\b(?:if|then|do|else|within "?[$\\w]+"?|yes_if)) *${name}\\b`, "m").test(code)), []);
});

test("a visitor's download is measured from a second in", async () => {
  const port = 20000 + (process.pid % 20000);
  await served(["--web", String(port)], () => {
    const got = spawnSync("python3", [join(here, "net.py"), "fetch", "127.0.0.1", String(port), "0.5"], { encoding: "utf8" });
    assert.ok(Number(got.stdout) > 1000, got.stdout + got.stderr);
    const none = spawnSync("python3", [join(here, "net.py"), "fetch", "127.0.0.1", "1", "0.5"], { encoding: "utf8" });
    assert.equal(none.stdout.trim(), "0");
  });
});

test("a block stays only when it was there at every look, for longer than any time the product knows, and nothing left", () => {
  const judge = /^judge_stays\(\).*$/m.exec(read("restarted-cases.sh"))[0];
  const [away] = /^AWAY=.*$/m.exec(read("restarted-cases.sh"));
  const wire = readFileSync(join(here, "../../../citadel-internal-service/citadel-vpn-helper-client/src/wire.rs"), "utf8");
  const silence = /SILENT_TUNNEL_ENDS_AFTER_SECS: u32 = (\d+) \* 60;/.exec(wire);
  assert.ok(Number(away.slice("AWAY=".length)) >= Number(silence[1]) * 60 * 1.5);
  const of = (...args) => spawnSync("bash", ["-euc", `${away}\n${judge}\njudge_stays "$@"`, "judge", ...args], { encoding: "utf8" }).stdout.trim();
  assert.equal(of("never", "0", "900"), "pass");
  for (const bad of [["after 600 s", "0", "900"], ["never", "1", "900"], ["never", "0", "899"]]) assert.equal(of(...bad), "fail");
});

test("the line no restarted agent may log under its block is one the agent has", () => {
  const [, line] = /says=\$\(said "\$host" "([^"]+)"\)/.exec(read("restarted-cases.sh"));
  assert.ok(readFileSync(join(here, "../../../citadel-internal-service/citadel-internal-service/src/kernel/vpn/ended.rs"), "utf8").includes(line), line);
});

test("no question asked is a pass only when they were counted before the tunnel and a contact was met", () => {
  const judge = /^judge_questions\(\).*$/m.exec(read("nodes.sh"))[0];
  const of = (...args) => spawnSync("bash", ["-euc", `${judge}\njudge_questions "$@"`, "judge", ...args], { encoding: "utf8" }).stdout.trim();
  assert.deepEqual([of("6", "6", "yes"), of("6", "7", "yes"), of("0", "3", "no"), of("0", "0", "yes"), of("6", "6", "no")], ["pass", "fail", "fail", "unproven", "unproven"]);
});

test("what must all hold is a pass only when all of it does", () => {
  const all = /^all_yes\(\).*$/m.exec(read("lab.sh"))[0];
  const of = (...args) => spawnSync("bash", ["-euc", `${all}\nall_yes "$@"`, "judge", ...args], { encoding: "utf8" }).stdout.trim();
  assert.deepEqual([of("yes", "yes"), of("yes", "no"), of("yes", ""), of("fail", "yes")], ["pass", "fail", "fail", "fail"]);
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
  const found = /^judge_found\(\).*$/m.exec(read("blocked-cases.sh"))[0];
  const foundOf = (...args) => spawnSync("bash", ["-euc", `${found}\njudge_found "$@"`, "judge", ...args], { encoding: "utf8" }).stdout.trim();
  assert.deepEqual([foundOf("yes", "yes"), foundOf("yes", "no"), foundOf("no", "yes")], ["pass", "fail", "unproven"]);
});
