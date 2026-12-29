/** TEMPORARY, with tolerate.mjs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { headline, readExpected, tolerate } from "./tolerate.mjs";
import { CASES, judge } from "./verdict.mjs";

const expected = readExpected();
const RESULT = { "known-failure": "fail", unproven: "unproven", waiting: "waiting" };
const LABEL = { "known-failure": /^KNOWN FAILURE, blocks the release$/, unproven: /^PROVES NOTHING YET$/, waiting: /^WAITING, not tested$/ };
const runOf = ({ run = "full" }) => run;
const run = (mode, change = {}) => {
  const results = new Map(CASES[mode].map((name) => [name, { result: change[name] ?? ((expected[name] && runOf(expected[name]) === mode && RESULT[expected[name].is]) || "pass"), seen: "x" }]));
  const report = { headline: "", verdicts: judge(mode, results) };
  tolerate(mode, report);
  return { ...report, of: (name) => report.verdicts.find((v) => v.name === name) };
};

test("a full run exactly as expected is not red, and prints no tolerated case as a pass", () => {
  const report = run("full");
  assert.deepEqual(report.verdicts.filter((v) => v.red), []);
  const named = (mode) => Object.entries(expected).filter(([, entry]) => runOf(entry) === mode);
  for (const mode of ["full", "split"]) for (const [name, { is }] of named(mode)) assert.match(run(mode).of(name).label, LABEL[is]);
  assert.match(report.headline, /\d+ known failures, \d+ proving nothing yet, \d+ waiting: THE VPN MUST NOT BE RELEASED/);
});

test("a tolerated case that passes, or fails instead of waiting, is red; so is every other failure", () => {
  const [restarted, eighth] = ["a-peer-that-restarted-connects-again", "traffic-after-60s"];
  const listed = (result) => {
    const verdicts = judge("split", new Map(CASES.split.map((name) => [name, { result: name === restarted ? result : "pass", seen: "x" }])));
    tolerate("split", { verdicts }, { [restarted]: { run: "split", is: "known-failure", why: "an example" } });
    return verdicts.find((v) => v.name === restarted);
  };
  assert.equal(listed("pass").red, true);
  assert.equal(listed("fail").red, false);
  assert.equal(run("split", { [restarted]: "fail" }).of(restarted).red, true, "no longer listed");
  assert.equal(run("full", { [eighth]: "fail" }).of(eighth).red, true, "a case that passed once is not tolerated again");
  assert.equal(run("full", { "traffic-over-a-relay-and-back-to-direct": "fail" }).of("traffic-over-a-relay-and-back-to-direct").red, true);
  assert.equal(run("full", { "leak-check-sees-a-planted-leak": "unproven" }).of("leak-check-sees-a-planted-leak").red, true);
});

test("split tolerates its own entries alone: it is what shows a failure in full is the tunnel's", () => {
  for (const name of CASES.split.filter((name) => !(expected[name] && runOf(expected[name]) === "split"))) assert.equal(run("split", { [name]: "fail" }).of(name).red, true, name);
});

test("an entry with no reason, or for no case, is refused; an empty list says so", () => {
  const report = () => ({ verdicts: judge("full", new Map()) });
  assert.throws(() => tolerate("full", report(), { "traffic-after-60s": { is: "known-failure" } }), /with its reason/);
  assert.throws(() => tolerate("full", report(), { nothing: { is: "waiting", why: "x" } }), /no case of verdict/);
  assert.throws(() => tolerate("full", report(), { "traffic-after-60s": { run: "spilt", is: "waiting", why: "x" } }), /in no run spilt/);
  assert.equal(headline({}), "0 known failures, 0 proving nothing yet, 0 waiting");
});
