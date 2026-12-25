/**
 * vpn-proof-run.sh: the window it refuses to start outside, and the shape of its failure path,
 * which removes the proof from both hosts by itself and fails loudly unless both hosts compare
 * equal to step 0. The removal, snapshots and comparison it calls are tested on their own
 * (install-vpn-proof, vpn-proof-sysctl, vpn-proof-snapshot); their run against hosts is the proof.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const RUN = fileURLToPath(new URL("../vpn-proof-run.sh", import.meta.url));
const source = readFileSync(RUN, "utf8");
const window = (at) => spawnSync("bash", [RUN, "window", at], { encoding: "utf8" });
const body = (name) => source.slice(source.indexOf(`${name}() {`), source.indexOf("\n}\n", source.indexOf(`${name}() {`)));
const arm = (name) => source.slice(source.indexOf(`  ${name})\n`), source.indexOf("    ;;\n", source.indexOf(`  ${name})\n`)));

test("the committed window decides: inside starts, outside and near an upgrade do not", () => {
  const { vpn_proof_window: w } = JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8"));
  const inside = window(`2026-12-24T${w.from}:30Z`);
  assert.equal(inside.status, 0, inside.stderr);
  assert.match(inside.stdout, /is inside the quiet window/);
  const outside = window("2026-12-24T07:00:00Z");
  assert.equal(outside.status, 1);
  assert.match(outside.stdout, /is outside/);
  assert.equal(window("not a time").status, 1);
  const [h, m] = w.to.split(":").map(Number);
  const before = (minutes) => new Date(Date.UTC(2026, 11, 24, h, m - minutes)).toISOString();
  const left = (minutes) => spawnSync("bash", [RUN, "window", before(minutes), "15"], { encoding: "utf8" }).status;
  assert.deepEqual([left(16), left(15), left(5)], [0, 1, 1], "with 15 minutes still to come");
});

test("begin refuses outside the window and before both dry runs were looked at", () => {
  const begin = arm("begin");
  assert.ok(begin.indexOf("in_window \"\" \"$(limit leftMinutes)\" ||") < begin.indexOf("snapshot \"$id\" before"));
  assert.match(begin, /dry-run-\$id\.txt" \] \|\| fail/);
  assert.match(body("baseline"), /probe > "\$DIR\/probe\.last" 2>&1 \|\| \{ tail -1 "\$DIR\/probe\.last"; return 1; \}/, "probed before anything is installed");
  assert.match(begin, /\.\/setup\.sh "\$id" vpn-proof \|\| \{ teardown; fail/);
});

test("the watch probes both families, and on any failure removes the proof from both hosts itself", () => {
  assert.match(body("probe"), /for family in "" --ipv6/);
  const watch = arm("watch");
  for (const check of ["probe >", "cpu_ok", "turn_check_ok", 'on_host "$CLIENT" "sudo -n bash $(limit lib)/install-vpn-proof.sh $check"']) assert.ok(watch.includes(check), check);
  assert.match(watch, /check=keep; if \[ -e "\$DIR\/tunnel-up" \]; then check=scope; fi/, "the host's own traffic before the tunnel, the whole scope after");
  assert.match(watch, /touch "\$DIR\/stop"\n\s+teardown\n\s+exit 1/);
});

test("begin installs the exit before the client; teardown removes the client first, compares both with step 0, probes, and fails loudly", () => {
  assert.match(arm("begin"), /for id in "\$EXIT" "\$CLIENT"; do\n\s+say "step 1: install on \$id"/);
  const t = body("teardown");
  assert.match(t, /for id in "\$CLIENT" "\$EXIT"; do\n\s+say "remove from \$id"\n\s+\.\/setup\.sh "\$id" vpn-proof --remove/);
  assert.match(t, /vpn-proof-snapshot\.mjs compare "\$DIR\/\$id-before\.txt" "\$DIR\/\$id-after\.txt" \|\| failed=1/);
  assert.match(t, /probe \|\| failed=1/);
  assert.match(t, /THE HOSTS ARE NOT AS THEY WERE/);
  assert.match(t, /mkdir "\$DIR\/teardown\.lock"/, "once, whoever asks first");
});

test("begin waits a bounded time for the tunnel, the watch running, and ends the run cleanly if it never comes", () => {
  const begin = arm("begin");
  assert.ok(begin.indexOf("nohup ./vpn-proof-run.sh watch") < begin.indexOf("await_tunnel"), "the relays are probed while it waits");
  assert.match(begin, /await_tunnel \|\| \{\n\s+if \[ -e "\$DIR\/stop" \]; then fail "the watch stopped the run[^\n]*\n\s+stop_watch\n\s+teardown\n\s+fail/);
  const wait = body("await_tunnel");
  assert.match(wait, /deadline=\$\(\(SECONDS \+ \$\(limit tunnelWaitSeconds\)\)\)/);
  assert.match(wait, /say "waiting for the client's tunnel/);
  assert.match(wait, /install-vpn-proof\.sh scope" > "\$DIR\/tunnel\.last" 2>&1; then touch "\$DIR\/tunnel-up"/);
  assert.match(wait, /\[ ! -e "\$DIR\/stop" \] \|\| return 1/, "a watch that stopped the run ends the wait");
  const end = arm("end");
  assert.match(end, /stop_watch\n/);
});

/** The script's own await_tunnel, with the login and the clock's limits stood in for: `host` is on_host's body. */
function awaitTunnel(host, before = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-await-"));
  before(dir);
  const script = `set -euo pipefail
DIR='${dir}' CLIENT=turn2
say() { printf '== %s\\n' "$*"; }
limit() { case "$1" in tunnelWaitSeconds) echo 3 ;; tunnelPollSeconds) echo 1 ;; *) echo "$1" ;; esac; }
on_host() { echo "$2" >> "$DIR/asked"; ${host}; }
${body("await_tunnel")}
}
await_tunnel`;
  const r = spawnSync("bash", ["-c", script], { encoding: "utf8", timeout: 20_000 });
  const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "");
  const seen = { status: r.status, out: r.stdout + r.stderr, up: existsSync(join(dir, "tunnel-up")), asked: read("asked") };
  rmSync(dir, { recursive: true, force: true });
  return seen;
}

test("the wait, run: it ends when the tunnel is up, when its time is up, and when the watch stopped the run", () => {
  const up = awaitTunnel(`case "$2" in *scope) [ "$(grep -c scope "$DIR/asked")" -ge 2 ] || { echo "target 9.9.9.9 is not routed"; return 1; } ;; esac`);
  assert.equal(up.status, 0, up.out);
  assert.ok(up.up, "the watch now checks the whole scope");
  assert.match(up.out, /waiting for the client's tunnel, \d+ s left: target 9\.9\.9\.9 is not routed/);

  const never = awaitTunnel("echo down; return 1");
  assert.equal(never.status, 1);
  assert.ok(!never.up);
  assert.match(never.out, /did not carry the targets within 3 s/);
  assert.doesNotMatch(never.asked, /systemctl/, "its unit starts a client agent that ended by itself");

  const stopped = awaitTunnel("return 1", (dir) => writeFileSync(join(dir, "stop"), ""));
  assert.equal(stopped.status, 1);
  assert.equal(stopped.asked, "", "nothing is asked of a host once the run is stopped");
});

test("the relays' secrets reach the probes only through their script, and teardown deletes them however it ends", () => {
  assert.match(body("probe"), /\.\/vpn-proof-secrets\.sh probe "\$\{VPN_PROOF_SECRETS:\?/);
  assert.doesNotMatch(source, /TURN_SECRET/);
  const t = body("teardown");
  const [last, gone, verdict] = ["probe || failed=1", 'vpn-proof-secrets.sh delete "$VPN_PROOF_SECRETS" || failed=1', 'if [ "$failed" = 1 ]'].map((x) => t.indexOf(x));
  assert.ok(last > 0 && last < gone && gone < verdict, "after the last probe, before the verdict, on either path");
  assert.match(arm("begin"), /baseline \|\| \{ \.\/vpn-proof-secrets\.sh delete/, "called off before anything was installed");
});

test("begin refuses a host that still holds an earlier proof, whose store would refuse a new identity", () => {
  const begin = arm("begin");
  const refuse = begin.indexOf("snapshot \"$id\" before; ! grep -q 'is still there$' \"$DIR/$id-before.txt\" || fail");
  assert.ok(refuse > 0 && refuse < begin.indexOf("./setup.sh"), "before anything is installed");
  assert.match(readFileSync(new URL("../server/vpn-proof-snapshot.sh", import.meta.url), "utf8"), /echo "\$path is still there"/, "the snapshot's own words");
});

test("the exit is installed first, and its install ends only once its agent has signed in", () => {
  assert.match(arm("begin"), /for id in "\$EXIT" "\$CLIENT"; do\s+say "step 1/);
  const install = readFileSync(new URL("../server/install-vpn-proof.sh", import.meta.url), "utf8");
  const waits = install.slice(install.lastIndexOf('if [ "$ROLE" = exit ] && [ "$DRY" = no ]'));
  assert.match(waits, /until ip link show dev "\$DEVICE"[^]*\|\| fail "no \$DEVICE after/);
  assert.ok(install.indexOf('act systemctl is-active "$UNIT"') < install.lastIndexOf('[ "$ROLE" = exit ] && [ "$DRY" = no ]'));
});
