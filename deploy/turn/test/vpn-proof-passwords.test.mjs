import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPT = new URL("../vpn-proof-passwords.sh", import.meta.url).pathname;
const run = (dir) => spawnSync("bash", [SCRIPT, dir], { encoding: "utf8" });
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-pw-"));
  chmodSync(dir, 0o700);
  return dir;
};
const mode = (p) => statSync(p).mode & 0o777;

test("each proof account gets a 0600 password file, and nothing secret is printed", () => {
  const dir = fresh();
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(dir).sort(), ["vpnproof-turn1.password", "vpnproof-turn2.password"]);
  for (const id of ["turn1", "turn2"]) {
    const file = join(dir, `vpnproof-${id}.password`);
    assert.equal(mode(file), 0o600);
    const pw = readFileSync(file, "utf8").trim();
    assert.match(pw, /^[0-9a-f]{48}$/);
    assert.ok(!r.stdout.includes(pw) && !r.stderr.includes(pw), "a password was printed");
  }
  assert.notEqual(readFileSync(join(dir, "vpnproof-turn1.password"), "utf8"), readFileSync(join(dir, "vpnproof-turn2.password"), "utf8"));
});

test("a password already made is kept: its account was registered with it", () => {
  const dir = fresh();
  assert.equal(run(dir).status, 0);
  const before = readFileSync(join(dir, "vpnproof-turn1.password"), "utf8");
  const again = run(dir);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /vpnproof-turn1: kept/);
  assert.equal(readFileSync(join(dir, "vpnproof-turn1.password"), "utf8"), before);
});

test("a directory others can enter, or a password file others can read, is refused", () => {
  const open = fresh();
  chmodSync(open, 0o755);
  assert.notEqual(run(open).status, 0);
  assert.deepEqual(readdirSync(open), []);

  const dir = fresh();
  writeFileSync(join(dir, "vpnproof-turn1.password"), "x\n", { mode: 0o644 });
  const r = run(dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not 600/);
});
