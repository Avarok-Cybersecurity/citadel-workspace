/**
 * setup.sh refuses `relay`, `wt` and `reboot` on a host where the VPN proof is installed: each
 * would flush or reset what the proof is a guest beside. The login and the release download are
 * stubs (stub-host.mjs); the stub's question is the one setup.sh really sends.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { stubHost } from "./stub-host.mjs";

const SETUP = fileURLToPath(new URL("../setup.sh", import.meta.url));
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const setup = (present, ...args) => {
  const host = stubHost();
  made.push(host.bin);
  return { r: spawnSync("bash", [SETUP, "turn1", ...args], { encoding: "utf8", env: host.env(present) }), host };
};

test("relay, wt and reboot are refused while the proof is installed, before anything is sent", () => {
  for (const verb of ["relay", "wt", "reboot"]) {
    const { r, host } = setup(true, verb);
    assert.equal(r.status, 1, verb);
    assert.match(r.stderr, new RegExp(`the VPN proof is installed on turn1: no ${verb} until \\./setup\\.sh turn1 vpn-proof --remove`));
    assert.deepEqual(host.mutations(), [], verb);
    assert.match(host.asked(), /test -e \/etc\/systemd\/system\/citadel-vpn-proof\.service \|\| test -e \/var\/lib\/citadel-vpn-proof-setup/);
  }
});

test("without the proof, they go on (to the stubbed download or login, where these tests stop)", () => {
  for (const verb of ["relay", "reboot"]) {
    const { host } = setup(false, verb);
    assert.ok(host.mutations().length > 0, `${verb} stopped at the guard\n${host.asked()}`);
  }
});

test("a dry run is not refused: it changes nothing", () => {
  const { r } = setup(true, "relay", "--dry-run");
  assert.doesNotMatch(r.stderr, /the VPN proof is installed/);
});

test("the proof's flags belong to the proof", () => {
  assert.match(setup(false, "relay", "--remove").r.stderr, /--remove is for vpn-proof/);
  assert.match(setup(false, "ssh", "--dry-run").r.stderr, /--dry-run is for relay, wt and vpn-proof/);
  assert.match(setup(false, "relay", "--bogus").r.stderr, /usage/);
});
