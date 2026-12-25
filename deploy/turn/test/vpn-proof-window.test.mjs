/** The run's quiet window: it never starts outside it, nor near an upgrade or reboot of either host. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { insideWindow, readWindow } from "../vpn-proof-inventory.mjs";
import { proofInventory } from "./vpn-proof-fixture.mjs";

const withWindow = (from, to) => {
  const i = proofInventory();
  i.vpn_proof_window = { from, to };
  return i;
};
const at = (hhmm) => new Date(`2026-12-24T${hhmm}:00Z`);

test("inside the window only, by UTC clock, its end excluded", () => {
  const i = proofInventory();
  assert.deepEqual(readWindow(i), { from: 240, to: 360 });
  for (const [t, inside] of [["03:59", false], ["04:00", true], ["05:59", true], ["06:00", false], ["12:00", false]]) {
    assert.equal(insideWindow(i, at(t)), inside, t);
  }
});

test("a window near or over a proof server's upgrade or reboot hour is refused, naming it", () => {
  // turn1 upgrades at 07:00 and reboots at 08:00; turn2 at 09:00 and 10:00.
  for (const [from, to, why] of [
    ["05:00", "06:30", /turn1's upgrade_at \(07:00\)/],
    ["06:30", "08:30", /turn1's upgrade_at/],
    ["10:30", "11:30", /turn2's reboot_at \(10:00\)/],
    ["08:30", "08:45", /at least 60 minutes/],
    ["23:00", "01:00", /at least 60 minutes/],
  ]) assert.throws(() => readWindow(withWindow(from, to)), why, `${from}-${to}`);
  assert.doesNotThrow(() => readWindow(withWindow("11:00", "13:00")));
});

test("a window that is missing or malformed is refused", () => {
  for (const w of [undefined, null, {}, { from: "4:00", to: "06:00" }, { from: "04:00", to: "06:00", tz: "ET" }, "04:00-06:00"]) {
    const i = proofInventory();
    i.vpn_proof_window = w;
    assert.throws(() => readWindow(i), /vpn_proof_window|HH:MM/, JSON.stringify(w));
  }
});
