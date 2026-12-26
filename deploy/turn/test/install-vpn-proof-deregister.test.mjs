// Teardown deregisters the staging account the proof's agent registered, before its store goes.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { removalFiles } from "../render-vpn-proof.mjs";
import { proofInventory } from "./vpn-proof-fixture.mjs";
import { inOrder, newHost, run, SCRIPT, staged } from "./vpn-proof-stage.mjs";

for (const id of ["turn1", "turn2"]) {
  test(`${id}: the removal deregisters the account after the agent stops and before its store and files go`, () => {
    const host = newHost();
    const { dir, state } = staged(id, { registered: true });
    const r = run(dir, host, true, "remove", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    inOrder(r.stdout,
      "would run: systemctl stop citadel-vpn-proof",
      "would run: systemctl start citadel-vpn-proof-deregister",
      `would run: rm -rf ${join(state, "agent")}`,
      "would run: userdel citadel-vpn-proof");
    assert.deepEqual(host.mutations(), []);
  });
}

test("the removal deletes the deregister's unit with the agent's, and names its account from the env alone", () => {
  assert.match(SCRIPT, /paths=\("\/etc\/systemd\/system\/\$UNIT\.service" "\/etc\/systemd\/system\/\$DEREGISTER_UNIT\.service" /);
  assert.match(removalFiles(proofInventory(), "turn2")["vpn-proof.env"], /^ACCOUNT=vpnproof-turn2$/m);
});

test("an agent that never registered (its store is empty or absent) has nothing to deregister", () => {
  const host = newHost();
  const { dir } = staged("turn1");
  const r = run(dir, host, true, "remove", "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /holds no account: nothing to deregister/);
  assert.doesNotMatch(r.stdout, /systemctl start citadel-vpn-proof-deregister/);
});

test("a deregister that fails still leaves the host clean, then fails loudly naming the account", () => {
  const host = newHost();
  const { dir, state } = staged("turn1", { registered: true });
  // Nothing of the proof is on the stub host but its store; `systemctl start` is refused (exit 99).
  const r = run(dir, host, false, "remove");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /vpnproof-turn1 was NOT deregistered/);
  assert.match(r.stdout, /the proof is gone/);
  assert.ok(!existsSync(join(state, "agent")), "the store is removed all the same");
  assert.match(host.asked(), /systemctl start citadel-vpn-proof-deregister/);
});
