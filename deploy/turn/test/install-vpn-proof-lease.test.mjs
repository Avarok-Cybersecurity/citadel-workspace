/** install-vpn-proof.sh on a stub host: the lease that has to be renewed, the host's own work, and a removal that stops short. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inOrder, newHost, run, runWith, SCRIPT, staged } from "./vpn-proof-stage.mjs";

test("the lease starts the drop timer again; once the timer has gone it refuses, so the watch ends the run", () => {
  const host = newHost();
  const { dir } = staged("turn2");
  // DRY is the script's own for `lease`: the stub reports what it was asked instead.
  const r = runWith({ STUB_TIMER: "yes" }, dir, host, true, "lease");
  assert.match(host.asked(), /systemctl stop citadel-vpn-proof-drop\.timer\nMUTATION/, r.stderr);
  const arm = SCRIPT.slice(SCRIPT.indexOf("arm_drop() {"), SCRIPT.indexOf("\n}\n", SCRIPT.indexOf("arm_drop() {")));
  inOrder(arm, 'systemctl stop "$DROP.timer"', '--unit="$DROP" --on-active="$1"', "revert-network");
  const gone = newHost();
  const late = run(dir, gone, true, "lease");
  assert.equal(late.status, 1);
  assert.match(late.stderr, /this host has taken the proof's network off, or is doing so/);
  assert.deepEqual(gone.mutations(), [], "it never starts the proof's timer over a host already put back");
});

test("setup.sh never leaves a host without its timer: a new login renews it, nothing stops it but the removal", () => {
  const setup = readFileSync(new URL("../setup.sh", import.meta.url), "utf8");
  assert.doesNotMatch(setup, /stop citadel-vpn-proof-drop/);
  assert.match(setup, /fresh "sudo -n bash [^\n]*install-vpn-proof\.sh lease && rm -rf turn-setup"/);
  assert.equal(SCRIPT.split('systemctl stop "$DROP.timer"').length, 3, "arming it again, and the removal");
});

/** `mode` with the host's routes as given: `dev` for the default, `target` for each target. */
function host({ dev = "ens3", target = "ens3", table = "no", services = "up", lookup = 0 } = {}, mode, id = "turn2") {
  const h = newHost();
  const { dir, state } = staged(id);
  const stub = (name, body) => { writeFileSync(join(h.bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "$STUB_LOG"\n${body}\n`); chmodSync(join(h.bin, name), 0o755); };
  stub("ip", `case "$*" in *"route show default") echo "default via 192.0.2.1 dev ${dev} proto static" ;; "route get "*) case " 9.9.9.9 2620:fe::fe 149.112.112.112 2620:fe::9 " in *" $3 "*) echo "$3 dev ${target} src 10.0.0.1" ;; *) echo "$3 dev ens3 src 10.0.0.1" ;; esac ;; esac`);
  stub("nft", `[ "$*" != "list table inet citadel_vpn_client" ] || [ ${table} = yes ]`);
  stub("resolvectl", `[ "$1" != query ] || exit ${lookup}`);
  stub("timeout", 'shift; exec "$@"');
  stub("systemctl", `case "$1" in is-active) [ ${services} = up ] ;; list-timers) ;; esac`);
  const r = spawnSync("bash", [join(dir, "install-vpn-proof.sh"), mode], { encoding: "utf8", env: h.env(true) });
  return { ...r, out: r.stdout + r.stderr, asked: h.asked(), state };
}

test("the host's own work is untouched only with its routes, lookups, coturn and edge as they were, and no table of the helper's", () => {
  for (const id of ["turn1", "turn2"]) assert.equal(host({}, "untouched", id).status, 0, id);
  assert.equal(host({ target: "tun0" }, "untouched").status, 0, "the targets may be anywhere");
  for (const [what, why] of [
    [{ dev: "tun0" }, /default route \(-4\) leaves by 'tun0'/],
    [{ table: "yes" }, /the helper made its table/],
    [{ services: "down" }, /coturn is not running/],
    [{ lookup: 1 }, /the host's own lookup fails/],
  ]) { const r = host(what, "untouched"); assert.equal(r.status, 1, JSON.stringify(what)); assert.match(r.out, why); }
});

test("a target still in a tunnel after both stopped: the rest of the network comes out, and the journal is kept", () => {
  assert.equal(host({}, "revert-network").status, 0);
  const r = host({ target: "tun0" }, "remove");
  assert.equal(r.status, 1);
  assert.match(r.out, /still leaves by 'tun0' with the agent and its helper stopped/);
  assert.match(r.out, /journal and the proof's files are kept/);
  assert.match(r.asked, /nft delete table inet citadel_vpn_proof/, "the proof's own table is out all the same");
  assert.doesNotMatch(r.asked, /daemon-reload|userdel/, "nothing after it");
});
