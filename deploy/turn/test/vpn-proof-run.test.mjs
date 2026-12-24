/**
 * vpn-proof-run.sh: the window it refuses to start outside, and the shape of its failure path,
 * which removes the proof from both hosts by itself and fails loudly unless both hosts compare
 * equal to step 0. The removal, snapshots and comparison it calls are tested on their own
 * (install-vpn-proof, vpn-proof-sysctl, vpn-proof-snapshot); their run against hosts is the proof.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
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
});

test("begin refuses outside the window and before both dry runs were looked at", () => {
  const begin = arm("begin");
  assert.ok(begin.indexOf("in_window ||") < begin.indexOf("snapshot \"$id\" before"));
  assert.match(begin, /dry-run-\$id\.txt" \] \|\| fail/);
  assert.ok(begin.indexOf("probe || fail") < begin.indexOf("./setup.sh \"$id\" vpn-proof ||"), "probed before anything is installed");
  assert.match(begin, /\.\/setup\.sh "\$id" vpn-proof \|\| \{ teardown; fail/);
});

test("the watch probes both families, and on any failure removes the proof from both hosts itself", () => {
  assert.match(body("probe"), /for family in "" --ipv6/);
  const watch = arm("watch");
  for (const check of ["probe >", "cpu_ok", "turn_check_ok", 'on_host "$CLIENT" "sudo -n bash $(limit lib)/install-vpn-proof.sh scope"']) assert.ok(watch.includes(check), check);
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
