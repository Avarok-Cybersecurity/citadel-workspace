/** The relays' TURN secrets for the VPN proof's probes: copied unseen, used by the probe alone, deleted. ssh is stood in for: a real one needs the relays. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../vpn-proof-secrets.sh", import.meta.url));
const SECRETS = { turn1: "a1".repeat(32), turn2: "b2".repeat(32) };
const { servers } = JSON.parse(readFileSync(new URL("../inventory.json", import.meta.url), "utf8"));
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** `answer(id)`: what the relay's login prints; undefined refuses the login. */
function setup(answer = (id) => `${SECRETS[id]}\n`) {
  const [dir, bin] = ["vpn-proof-sec-", "vpn-proof-bin-"].map((p) => mkdtempSync(join(tmpdir(), p)));
  made.push(dir, bin);
  chmodSync(dir, 0o700);
  const arms = servers.map((s) => (answer(s.id) === undefined ? `*@${s.ipv4}*) exit 255 ;;` : `*@${s.ipv4}*) printf '%s' '${answer(s.id)}' ;;`));
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\necho "$*" >> '${bin}/asked'\ncase "$*" in ${arms.join("\n")}\nesac\n`, { mode: 0o755 });
  const run = (...args) => {
    const r = spawnSync("bash", [SCRIPT, args[0], dir, ...args.slice(1)], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    for (const s of Object.values(SECRETS)) assert.ok(!(r.stdout + r.stderr).includes(s), "a secret was printed");
    return r;
  };
  return { dir, bin, run };
}

test("copy reads the one file from each proof relay into its own 0600 file, showing neither", () => {
  const { dir, bin, run } = setup();
  const r = run("copy");
  assert.equal(r.status, 0, r.stderr);
  for (const [id, secret] of Object.entries(SECRETS)) {
    const path = join(dir, `relay-${id}.turn-secret`);
    assert.equal(readFileSync(path, "utf8").trim(), secret);
    assert.equal(statSync(path).mode & 0o777, 0o600);
  }
  const asked = readFileSync(join(bin, "asked"), "utf8").trim().split("\n");
  assert.equal(asked.length, 2);
  for (const line of asked) assert.match(line, / sudo -n cat \/etc\/turn\/secret$/);
});

test("a relay that refuses, or answers with anything else, leaves neither secret behind", () => {
  for (const second of [undefined, "", "sudo: a password is required\n", `${SECRETS.turn2}x\n`]) {
    const { dir, run } = setup((id) => (id === "turn1" ? `${SECRETS.turn1}\n` : second));
    assert.notEqual(run("copy").status, 0, String(second));
    assert.deepEqual(readdirSync(dir), []);
  }
});

test("a directory others can enter, or one in a repository, is refused before any login", () => {
  const open = setup();
  chmodSync(open.dir, 0o755);
  const repo = setup();
  spawnSync("git", ["init", "-q", repo.dir]);
  for (const s of [open, repo]) {
    assert.notEqual(s.run("copy").status, 0);
    assert.throws(() => readFileSync(join(s.bin, "asked")), /ENOENT/);
  }
});

test("the probe is given both in its environment and neither in its arguments; without them it refuses", () => {
  const { dir, bin, run } = setup();
  assert.match(run("probe", "relay").stderr, /copy first/);
  run("copy");
  writeFileSync(join(bin, "node"), `#!/bin/sh\ncase "$1" in probe/cli.mjs) echo "args: $*"; [ "$TURN_SECRET_TURN1" = '${SECRETS.turn1}' ] && [ "$TURN_SECRET_TURN2" = '${SECRETS.turn2}' ] && echo both ;; *) exec '${process.execPath}' "$@" ;; esac\n`, { mode: 0o755 });
  const r = run("probe", "relay", "--ipv6");
  assert.equal(r.stdout, "args: probe/cli.mjs relay --ipv6\nboth\n", r.stderr);
  chmodSync(join(dir, "relay-turn1.turn-secret"), 0o644);
  assert.notEqual(run("probe", "relay").status, 0, "readable by others");
});

test("delete takes both and any half-made copy, leaves the operator's other files, and says so", () => {
  const { dir, run } = setup();
  run("copy");
  for (const name of [".relay-turn1.abc123", "vpnproof-turn1.password"]) writeFileSync(join(dir, name), "x");
  const r = run("delete");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /gone from this machine/);
  assert.deepEqual(readdirSync(dir), ["vpnproof-turn1.password"]);
  assert.equal(run("delete").status, 0, "again is fine");
});
