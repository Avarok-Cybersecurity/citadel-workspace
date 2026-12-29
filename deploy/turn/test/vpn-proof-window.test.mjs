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
    ["23:30", "00:15", /at least 60 minutes/],
    ["04:00", "04:00", /at least 60 minutes/],
    ["23:00", "06:01", /turn1's upgrade_at/],
    ["10:59", "05:00", /turn2's reboot_at/],
    ["12:00", "11:00", /turn1's upgrade_at/],
  ]) assert.throws(() => readWindow(withWindow(from, to)), why, `${from}-${to}`);
  assert.doesNotThrow(() => readWindow(withWindow("11:00", "13:00")));
});

test("a window past midnight holds on both sides of it, and to its end with the minutes still needed", () => {
  const i = withWindow("18:00", "05:00");
  assert.deepEqual(readWindow(i), { from: 1080, to: 1740 });
  const inside = (iso, more = 0) => insideWindow(i, new Date(iso)) && insideWindow(i, new Date(Date.parse(iso) + more * 60_000));
  for (const [iso, more, is] of [
    ["2026-12-25T17:59:59Z", 0, false], ["2026-12-25T18:00:00Z", 0, true],
    ["2026-12-25T23:59:59Z", 0, true], ["2026-12-26T00:00:00Z", 0, true], ["2026-12-26T00:01:00Z", 0, true],
    ["2026-12-25T23:30:00Z", 100, true], ["2026-12-25T23:59:00Z", 15, true],
    ["2026-12-26T03:19:00Z", 100, true], ["2026-12-26T03:20:00Z", 100, false],
    ["2026-12-26T04:44:00Z", 15, true], ["2026-12-26T04:45:00Z", 15, false],
    ["2026-12-26T04:59:00Z", 0, true], ["2026-12-26T05:00:00Z", 0, false], ["2026-12-26T12:00:00Z", 0, false],
  ]) assert.equal(inside(iso, more), is, `${iso} +${more}`);
  assert.doesNotThrow(() => readWindow(withWindow("11:00", "06:00")), "as wide as both hosts' hours allow");
});

test("a window that is missing or malformed is refused", () => {
  for (const w of [undefined, null, {}, { from: "4:00", to: "06:00" }, { from: "04:00", to: "06:00", tz: "ET" }, "04:00-06:00"]) {
    const i = proofInventory();
    i.vpn_proof_window = w;
    assert.throws(() => readWindow(i), /vpn_proof_window|HH:MM/, JSON.stringify(w));
  }
});
