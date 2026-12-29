/**
 * vpn-proof-drill.sh, run: the gap a command of the run opens in the client's tunnel, and the drill
 * `begin` passes before any step. `lib_on`'s host is stood in for (its own checks are tested in
 * install-vpn-proof-lease.test.mjs); the decisions and their order are the script's.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { VPN_PROOF } from "../limits.mjs";

const TURN = fileURLToPath(new URL("..", import.meta.url));
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** The script sourced with a stand-in login; `host` is on_host's body ($1 the host, $2 the command). */
function sh(command, { host = ":", files = {}, snapshot = "cp \"$DIR/$1-before.txt\" \"$DIR/$1-$2.txt\"", probe = ":" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-drill-"));
  made.push(dir);
  const state = "### firewall\nx\n### forwarding\ny\n### links\nens3\n### routes\nr\n### dns\nd\n";
  for (const [name, text] of Object.entries({ "turn1-before.txt": state, "turn2-before.txt": state, ...files })) writeFileSync(join(dir, name), text);
  // Its own directory, with a stand-in setup.sh: no test here can reach the one that logs in.
  copyFileSync(join(TURN, "vpn-proof-snapshot.mjs"), join(dir, "vpn-proof-snapshot.mjs"));
  writeFileSync(join(dir, "setup.sh"), `#!/bin/sh\necho "setup $*" >> '${dir}/did'\n`, { mode: 0o755 });
  const r = spawnSync("bash", ["-c", `set -euo pipefail
cd '${dir}'
DIR='${dir}' EXIT=turn1 CLIENT=turn2
say() { echo "== $*"; }
limit() { case "$1" in gapSeconds) echo 60 ;; drillSeconds) echo 1 ;; drillLeaseSeconds) echo 0 ;; *) echo "$1" ;; esac; }
. '${TURN}/vpn-proof-drill.sh'
on_host() { echo "host $1 $2" >> "$DIR/did"; ${host}; }
probe() { echo probe >> "$DIR/did"; ${probe}; }
snapshot() { ${snapshot}; }
await_tunnel() { echo tunnel >> "$DIR/did"; }
kill() { echo "watch $1" >> "$DIR/did"; }
sleep() { [ "$1" != 5 ] || SECONDS=$((SECONDS + 5)); }
${command}`], { encoding: "utf8" });
  const read = (n) => (existsSync(join(dir, n)) ? readFileSync(join(dir, n), "utf8") : "");
  return { status: r.status, out: r.stdout + r.stderr, did: read("did"), gap: existsSync(join(dir, "gap")) };
}
const noScope = 'case "$2" in *scope) echo "target 9.9.9.9 is not routed into the tunnel (dev ens3)"; return 1 ;; esac';
const now = () => Math.floor(Date.now() / 1000);

test("a tunnel that is away in a gap nobody opened stops the run; in one a command opened it does not", () => {
  const routes = (files, host = noScope) => sh("routes_ok", { host, files });
  assert.notEqual(routes({ "tunnel-up": "" }).status, 0, "nobody opened it");
  assert.notEqual(routes({ "tunnel-up": "", gap: `${now() - 1}` }).status, 0, "it has run out");
  assert.notEqual(routes({ "tunnel-up": "", gap: "soon" }).status, 0, "what cannot be read opens nothing");
  assert.equal(routes({ "tunnel-up": "", gap: `${now() + 60}` }).status, 0);
  assert.equal(routes({}).status, 0, "before the tunnel was ever up");
  const own = 'case "$2" in *keep | *scope) return 1 ;; esac';
  assert.notEqual(routes({ "tunnel-up": "", gap: `${now() + 60}` }, own).status, 0, "the host's own traffic is checked in every gap");
});

test("a check already under way when a command opens the gap is asked again, not failed", () => {
  const r = sh("routes_ok", { files: { "tunnel-up": "" }, host: 'case "$2" in *scope) open_gap; return 1 ;; esac' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.did, /scope\n.*keep/);
});

test("only the run's own commands open a gap, each as short as limits.mjs says and shorter than the lease", () => {
  const source = readFileSync(join(TURN, "vpn-proof-run.sh"), "utf8");
  const unit = source.slice(source.indexOf("  unit)\n"), source.indexOf("  control)\n"));
  assert.ok(unit.indexOf("open_gap") > 0 && unit.indexOf("open_gap") < unit.indexOf("systemctl $what"), "before the command");
  assert.equal(source.split("open_gap").length, 2, "nowhere else in the run");
  assert.ok(VPN_PROOF.gapSeconds + 4 * VPN_PROOF.watchSeconds < VPN_PROOF.dropMinutes * 60, "the lease outlives a gap");
});

test("the drill, run: hung, dead, then silent, each host asked and the relays probed every time, and the gap closed", () => {
  const r = sh("drill", { files: { "watch.pid": "1" } });
  assert.equal(r.status, 0, r.out);
  const order = ["kill -s STOP", "host turn1 sudo -n bash lib/install-vpn-proof.sh untouched", "host turn2 sudo -n bash lib/install-vpn-proof.sh untouched", "probe", "kill -s CONT", "kill -s KILL", "untouched", "probe", "tunnel", "watch -STOP", "lease 0", "lease 0", "watch -CONT", "setup turn1 vpn-proof", "setup turn2 vpn-proof", "tunnel"];
  let at = -1;
  for (const step of order) { const next = r.did.indexOf(step, at + 1); assert.ok(next > at, `${step}\n${r.did}`); at = next; }
  assert.ok(!r.gap, "nothing may be missing afterwards");
  assert.match(r.out, /turn1 is as it was at step 0, with no command from here/);
});

test("a comparison that did not run is not one that found no difference", () => {
  const r = sh('node() { :; }; drill', { files: { "watch.pid": "1" } });
  assert.notEqual(r.status, 0);
  assert.match(r.out, /did not put its own network back/);
});

test("a host's own work affected, a failed probe, or a host that does not take the proof off fails the drill, and the watch goes on", () => {
  const files = { "watch.pid": "1" };
  const affected = sh("drill", { files, host: 'case "$1 $2" in "turn2 "*untouched) return 1 ;; esac' });
  assert.notEqual(affected.status, 0);
  assert.match(affected.out, /agent hung: turn2's own traffic is affected/);
  assert.match(affected.did, /kill -s CONT/, "a hung agent is let go again");
  assert.notEqual(sh("drill", { files, probe: "return 1" }).status, 0);
  const left = sh("drill", { files, snapshot: 'sed "s/^r$/r2 dev tun0/" "$DIR/$1-before.txt" > "$DIR/$1-$2.txt"' });
  assert.notEqual(left.status, 0);
  assert.match(left.out, /\+ routes: r2 dev tun0[^]*turn1 did not put its own network back/);
  assert.doesNotMatch(left.out, /as it was at step 0/);
  assert.match(left.did, /watch -CONT\n$/, "never left stopped, and the proof not put back on");
});
