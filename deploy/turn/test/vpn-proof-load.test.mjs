/** People's calls come first: the baseline, the limit a slower relay passes, and the benchmark steps that wait or are skipped. ssh is stood in for. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { VPN_PROOF } from "../limits.mjs";
import { baselineOf, degraded, hostLoad, limitOf, probeTimes } from "../vpn-proof-load.mjs";

const TURN = fileURLToPath(new URL("..", import.meta.url));
const { servers } = JSON.parse(readFileSync(join(TURN, "inventory.json"), "utf8"));
const made = [];
after(() => made.forEach((f) => f()));

const probe = (relay, allocate = 40) => `turn1\n${[relay - 1, relay, relay + 1].map((r) => `  ok    udp relays over IPv4 (allocated in ${allocate} ms, relayed in ${r} ms)`).join("\n")}\nevery step held\n`;
const reading = (ports, bytes) => [...ports.map((p) => `udp 192.0.2.1:${p}`), "udp 0.0.0.0:3478", `uplink ${bytes} 0`, ""].join("\n");
const load = (first, second = first) => `${reading(first, 0)}===\n${reading(second, 12_500_000)}`;
const rounds = (relays) => relays.map((relayMs, i) => ({ at: i * 60_000, allocateMs: 40, relayMs, allocations: i, mbps: 1 }));

test("a call is a relay port open at both readings; a probe, over between them, and the host's own ports are not", () => {
  assert.deepEqual(hostLoad(load([49152, 50000, 40000], [49152, 60000, 40000])), { allocations: 1, mbps: 10 });
  assert.equal(hostLoad(load([])).allocations, 0);
  assert.throws(() => hostLoad(reading([], 0)), /not two readings/);
  assert.throws(() => hostLoad("udp 1:1\n===\n"), /no uplink/);
});

test("the baseline is ten minutes and ten probes at least, and its limit clears its own worst", () => {
  const b = baselineOf(rounds([30, 31, 30, 32, 30, 47, 30, 30, 31, 30, 30]));
  assert.deepEqual([b.seconds, b.relayMs, b.allocations], [600, { median: 30, limit: 47 }, 10]);
  assert.throws(() => baselineOf(rounds([30, 30, 30])), /10 rounds over 600 s at least/);
  assert.throws(() => baselineOf([]), /not 0 over 0 s/);
  assert.equal(limitOf([10, 10]), 20, "10 ms over a small median, not half of it");
  assert.equal(limitOf([60, 60]), 90, "half again over a large one");
});

test("a probe past the limit is degraded, one at it is not, and one with no times is never a pass", () => {
  const b = baselineOf(rounds(Array(11).fill(30)));
  assert.deepEqual(degraded(b, probeTimes(probe(45))), []);
  assert.match(degraded(b, probeTimes(probe(46)))[0], /relayMs is 46 ms, over its limit of 45/);
  assert.match(degraded(b, probeTimes(probe(30, 61)))[0], /allocateMs is 61/);
  assert.throws(() => probeTimes("  FAIL  udp relays"), /no times/);
  assert.equal(degraded(b, { allocateMs: NaN, relayMs: 1 }).length, 1);
});

/** A run's directory, a login that answers with `calls` open relay ports, and a watch that lives. */
function world({ calls = [], watching = true, stepsDone = 0, onIperf = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-load-")), bin = mkdtempSync(join(tmpdir(), "vpn-proof-load-bin-"));
  const watch = spawn("sleep", ["60"]);
  made.push(() => { watch.kill(); for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }); });
  writeFileSync(join(dir, "baseline.json"), JSON.stringify(baselineOf(rounds(Array(11).fill(30)))));
  writeFileSync(join(dir, "load"), load(calls));
  writeFileSync(join(dir, "watch.pid"), watching ? String(watch.pid) : "999999");
  if (stepsDone) writeFileSync(join(dir, "steps-done"), String(stepsDone));
  writeFileSync(join(bin, "ssh"), `#!/bin/sh
for last; do :; done
echo "$last" >> '${dir}/asked'
case "$last" in *"ss -Huan"*) cat '${dir}/load' ;; *"iperf3 -J"*) ${onIperf || ":"}; echo '{"end":{"sum_received":{"bits_per_second":10000000},"sum_sent":{"retransmits":2}}}' ;; esac
`, { mode: 0o755 });
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\n", { mode: 0o755 });
  const bench = (...args) => spawnSync("bash", [join(TURN, "vpn-proof-bench.sh"), args[0], dir, ...args.slice(1)], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
  return { dir, bench, read };
}
const { steps } = VPN_PROOF.load;
const firstTop = steps.findIndex((s) => s.rate === "0");

test("the steps go up from the lowest, one a call, and the uncapped ones come last", () => {
  const mbit = steps.map((s) => (s.rate === "0" ? Infinity : Number(s.rate.replace("M", ""))));
  assert.deepEqual(mbit, [...mbit].sort((a, b) => a - b));
  const w = world({ calls: [50000] });
  const r = w.bench("tunnel", "192.0.2.9");
  assert.equal(r.status, 0, r.stderr);
  assert.match(w.read("asked"), /iperf3 -J -c 192\.0\.2\.9 -t 30 -b 10M -P 1/);
  assert.equal(w.read("steps-done").trim(), "1");
  assert.match(w.read("tunnel.jsonl"), /"step":"10M","mbps":10,"retransmits":2/);
});

test("with a call on a relay, or a load that cannot be read, the uncapped steps and the max profile are skipped", () => {
  for (const change of [{ calls: [50000] }, { calls: null }]) {
    const w = world({ calls: change.calls ?? [], stepsDone: firstTop });
    if (change.calls === null) writeFileSync(join(w.dir, "load"), "nonsense");
    const r = w.bench("tunnel", "192.0.2.9");
    assert.match(r.stdout, /SKIPPED: calls are on the relays/);
    assert.match(w.bench("profile", servers[0].id, "max", "off", "30", "1200").stdout, /max profile SKIPPED/);
    assert.doesNotMatch(w.read("asked"), /iperf3 -J|tun_profile_bench/);
  }
  const quiet = world({ stepsDone: firstTop });
  assert.equal(quiet.bench("tunnel", "192.0.2.9").status, 0);
  assert.match(quiet.read("asked"), /iperf3 -J .* -b 0 -P 1/);
});

test("nothing is measured without the watch, after a stop, or without a baseline; a stop during a step ends the steps", () => {
  assert.match(world({ watching: false }).bench("tunnel", "192.0.2.9").stderr, /the watch is not running/);
  const stopped = world();
  writeFileSync(join(stopped.dir, "stop"), "");
  assert.match(stopped.bench("tunnel", "192.0.2.9").stderr, /was stopped/);
  const bare = world();
  rmSync(join(bare.dir, "baseline.json"));
  assert.match(bare.bench("tunnel", "192.0.2.9").stderr, /no baseline/);
  const w = world({ onIperf: "touch \"$STOP\"" });
  process.env.STOP = join(w.dir, "stop");
  const r = w.bench("tunnel", "192.0.2.9");
  delete process.env.STOP;
  assert.equal(r.status, 1);
  assert.equal(w.read("steps-done"), "", "the step is not counted as done");
});

test("the watch, run: a relay slower than the baseline stops the run and removes the proof", () => {
  const source = readFileSync(join(TURN, "vpn-proof-run.sh"), "utf8");
  const arm = source.slice(source.indexOf("  watch)\n") + 9, source.indexOf("    ;;\n", source.indexOf("  watch)\n")));
  const watch = (relayMs, closing = false) => {
    const w = world();
    writeFileSync(join(w.dir, "answer"), probe(relayMs));
    // One quiet round ends the loop, so a content watch is over too.
    const script = `set -euo pipefail\ncd '${TURN}'\nDIR='${w.dir}' EXIT=turn1 CLIENT=turn2\nneed_dir() { :; }\nsay() { echo "== $*"; }\nlimit() { echo 0; }\nprobe() { cat "$DIR/answer"; }\ncpu_ok() { :; }\nroutes_ok() { echo routes > "$DIR/scope.last"; }\nin_gap() { return 1; }\nlib_on() { :; }\nturn_check_ok() { :; }\nin_window() { ${closing ? "return 1" : ":"}; }\nsleep() { touch "$DIR/stop"; }\nteardown() { echo TORN DOWN; }\n${arm}`;
    const r = spawnSync("bash", ["-c", script], { encoding: "utf8" });
    return { ...r, aborted: w.read("aborted") };
  };
  const fine = watch(45);
  assert.equal(fine.status, 0, fine.stderr);
  assert.doesNotMatch(fine.stdout, /TORN DOWN/);
  const slow = watch(46);
  assert.equal(slow.status, 1);
  assert.match(slow.stdout, /STOP: the relays are slower than before the proof: relayMs is 46 ms.*\nTORN DOWN/);
  assert.match(slow.aborted, /slower/);
  assert.match(watch(45, true).stdout, /STOP: the window closes in under 0 minutes.*\nTORN DOWN/, "removed before the window ends");
});

test("begin takes the baseline before it installs anything, and only with the window still open the window", () => {
  const source = readFileSync(join(TURN, "vpn-proof-run.sh"), "utf8");
  const begin = source.slice(source.indexOf("  begin)\n"), source.indexOf("    ;;\n", source.indexOf("  begin)\n")));
  const at = ["baseline || {", "in_window \"\" \"$(limit teardownMinutes)\" || { ./vpn-proof-secrets.sh delete", "./setup.sh \"$id\" vpn-proof ||"].map((x) => begin.indexOf(x));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
});
