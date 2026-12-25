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
import { WORKSPACE } from "./vpn-proof-fixture.mjs";

const SETUP = fileURLToPath(new URL("../setup.sh", import.meta.url));
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const setup = (present, ...args) => setupWith({}, present, ...args);
const setupWith = (extra, present, ...args) => {
  const host = stubHost();
  made.push(host.bin);
  const env = { ...host.env(present), ...extra };
  if (!("VPN_PROOF_SERVER" in extra)) delete env.VPN_PROOF_SERVER;
  return { r: spawnSync("bash", [SETUP, "turn1", ...args], { encoding: "utf8", env }), host };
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

test("the proof's install and dry run need the operator's workspace address, refused before anything is sent", () => {
  for (const flags of [[], ["--dry-run"]]) {
    const { r, host } = setup(false, "vpn-proof", ...flags);
    assert.equal(r.status, 1, flags.join());
    assert.match(r.stderr, /VPN_PROOF_SERVER is not set/);
    assert.equal(host.asked(), "", flags.join());
  }
});

test("removing the proof never waits on the workspace address", () => {
  const { r, host } = setup(false, "vpn-proof", "--remove");
  assert.doesNotMatch(r.stderr, /VPN_PROOF_SERVER/);
  assert.notEqual(host.asked(), "", `removal stopped before the host\n${r.stderr}`);
});

test("with the address set, the dry run goes on past the check", () => {
  const { r } = setupWith({ VPN_PROOF_SERVER: WORKSPACE }, false, "vpn-proof", "--dry-run");
  assert.doesNotMatch(r.stderr, /VPN_PROOF_SERVER/);
});

test("the client's install and dry run need the operator's targets, refused before anything is sent", () => {
  for (const flags of [[], ["--dry-run"]]) {
    const host = stubHost();
    made.push(host.bin);
    const env = { ...host.env(false), VPN_PROOF_SERVER: WORKSPACE };
    delete env.VPN_PROOF_TARGETS;
    const r = spawnSync("bash", [SETUP, "turn2", "vpn-proof", ...flags], { encoding: "utf8", env });
    assert.equal(r.status, 1, flags.join());
    assert.match(r.stderr, /VPN_PROOF_TARGETS is not set/);
    assert.equal(host.asked(), "", flags.join());
  }
});
