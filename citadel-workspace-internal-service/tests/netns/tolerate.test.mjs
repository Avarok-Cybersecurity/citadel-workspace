/** TEMPORARY, with tolerate.mjs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { headline, readExpected, tolerate } from "./tolerate.mjs";
import { CASES, judge } from "./verdict.mjs";

const expected = readExpected();
const RESULT = { "known-failure": "fail", unproven: "unproven", waiting: "waiting" };
const LABEL = { "known-failure": /^KNOWN FAILURE, blocks the release$/, unproven: /^PROVES NOTHING YET$/, waiting: /^WAITING, not tested$/ };
const run = (mode, change = {}) => {
  const results = new Map(CASES[mode].map((name) => [name, { result: change[name] ?? ((mode === "full" && RESULT[expected[name]?.is]) || "pass"), seen: "x" }]));
  const report = { headline: "", verdicts: judge(mode, results) };
  tolerate(mode, report);
  return { ...report, of: (name) => report.verdicts.find((v) => v.name === name) };
};

test("a full run exactly as expected is not red, and prints no tolerated case as a pass", () => {
  const report = run("full");
  assert.deepEqual(report.verdicts.filter((v) => v.red), []);
  for (const [name, { is }] of Object.entries(expected)) assert.match(report.of(name).label, LABEL[is]);
  assert.match(report.headline, /\d+ known failures, \d+ proving nothing yet, \d+ waiting: THE VPN MUST NOT BE RELEASED/);
});

test("a tolerated case that passes, or fails instead of waiting, is red; so is every other failure", () => {
  assert.equal(run("full", { "traffic-after-60s": "pass" }).of("traffic-after-60s").red, true);
  assert.equal(run("full", { "traffic-over-a-relay-and-back-to-direct": "fail" }).of("traffic-over-a-relay-and-back-to-direct").red, true);
  for (const result of ["fail", "pass"]) assert.equal(run("full", { "nothing-else-leaves": result }).of("nothing-else-leaves").red, true);
  assert.equal(run("full", { "leak-check-sees-a-planted-leak": "unproven" }).of("leak-check-sees-a-planted-leak").red, true);
});

test("nothing is tolerated in split: it is what shows a failure in full is the tunnel's", () => {
  for (const name of CASES.split) assert.equal(run("split", { [name]: "fail" }).of(name).red, true, name);
});

test("an entry with no reason, or for no case, is refused; an empty list says so", () => {
  const report = () => ({ verdicts: judge("full", new Map()) });
  assert.throws(() => tolerate("full", report(), { "traffic-after-60s": { is: "known-failure" } }), /with its reason/);
  assert.throws(() => tolerate("full", report(), { nothing: { is: "waiting", why: "x" } }), /no case of verdict/);
  assert.equal(headline({}), "0 known failures, 0 proving nothing yet, 0 waiting");
});
