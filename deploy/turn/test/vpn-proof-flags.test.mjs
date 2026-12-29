/** vpn-proof-flags.sh: whether the pinned agent takes the units' flags, asked with --help so nothing starts. The agent is stood in for by a parser as strict as its own: the real one is a Linux release. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deregisterUnit } from "../render-vpn-proof-units.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const entry = { role: "exit", uplink: "ens3" };
const flagsOf = (text) => [...text.matchAll(/ (--[a-z-]+)/g)].map((m) => m[1]);

function ask(known, unit = deregisterUnit(entry)) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-flags-"));
  copyFileSync(new URL("../server/vpn-proof-flags.sh", import.meta.url), join(dir, "f.sh"));
  writeFileSync(join(dir, "citadel-vpn-proof-deregister.service"), unit);
  writeFileSync(join(dir, "citadel-vpn-proof-agent"), `#!/usr/bin/env bash
for a in "$@"; do case "$a" in --help) echo usage; exit 0 ;; ${known.join("|")}) ;; --*) echo "error: unexpected argument '$a' found" >&2; exit 2 ;; esac; done
touch started`, { mode: 0o755 });
  const r = spawnSync("bash", [join(dir, "f.sh")], { encoding: "utf8" });
  const started = existsSync(join(dir, "started"));
  rmSync(dir, { recursive: true, force: true });
  return { ...r, started };
}
const all = flagsOf(deregisterUnit(entry).match(/^ExecStart=.*$/m)[0]);

test("an agent that knows every flag passes without starting; one that lacks any is refused by the flag's name", () => {
  assert.ok(all.includes("--vpn-startup") && all.includes("--vpn-deregister"));
  const good = ask(all);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(good.started, false);
  for (const lacking of all) {
    const r = ask(all.filter((f) => f !== lacking));
    assert.equal(r.status, 1, lacking);
    assert.ok(r.stderr.includes(`'${lacking}'`), r.stderr);
  }
});

test("a unit that does not give the two flags is no evidence, and is refused", () => {
  assert.equal(ask(all, "ExecStart=/x --bind y\n").status, 1);
});

test("setup.sh asks it before the installer, on a dry run too, and never on a removal", () => {
  const arm = read("setup.sh").split("\n  vpn-proof)\n")[1];
  const at = arm.indexOf(`if [ "$mode" = install ]; then fresh 'bash turn-setup/vpn-proof-flags.sh ||`);
  assert.ok(at > 0 && at < arm.indexOf("install-vpn-proof.sh"));
});
