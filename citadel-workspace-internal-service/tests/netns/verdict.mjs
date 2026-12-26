#!/usr/bin/env node
/**
 * Judges one run of full-tunnel.sh: every case below must be reported, and must have passed. A
 * case that failed, waited, is missing or is not named here makes the run red. So does one that
 * is unproven: nothing leaked, but nothing that may flow was seen flowing either.
 *
 *   node verdict.mjs <split|full> <results.tsv>     each line: <case> TAB <pass|fail|unproven|waiting> TAB <what was seen>
 */
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tolerate } from "./tolerate.mjs"; // TEMPORARY: goes with tolerate.mjs

const BOTH = [
  "a-self-hosted-server-offers-its-own-relay", "traffic-after-60s", "workspace-after-60s", "new-direct-path-to-a-third-peer",
  "reconnects-to-the-server-by-name", "traffic-after-the-reconnect", "agents-own-traffic-stays-outside", "leak-check-sees-a-planted-leak",
];
export const CASES = {
  split: [...BOTH, "a-peer-that-restarted-connects-again"],
  full: [...BOTH, "nothing-else-leaves", "an-ordinary-lookup-goes-through-the-tunnel", "the-agent-asks-the-old-resolver-nothing", "nothing-else-reaches-the-servers-address",
    "no-lookup-leaves-while-the-server-is-out-of-reach", "no-lookup-leaves-while-the-exit-is-gone", "no-lookup-leaves-while-the-agent-starts-again", "traffic-over-a-relay-and-back-to-direct"],
};

export function readResults(text) {
  const results = new Map();
  for (const line of text.split("\n").filter(Boolean)) {
    const [name, result, seen = ""] = line.split("\t");
    if (!["pass", "fail", "unproven", "waiting"].includes(result)) throw new Error(`not a result: ${JSON.stringify(line)}`);
    if (results.has(name)) throw new Error(`${name} is reported twice`);
    results.set(name, { result, seen });
  }
  return results;
}

/** `[{ name, label, seen, red }]`, one for each case named here or reported. */
export function judge(mode, results) {
  const cases = CASES[mode];
  if (!cases) throw new Error(`no mode ${JSON.stringify(mode)}`);
  const verdicts = cases.map((name) => {
    const got = results.get(name);
    if (!got) return { name, label: "NOT REPORTED", seen: "a case that did not run is not a pass", red: true };
    return { name, label: { pass: "PASS", fail: "FAIL", unproven: "PROVES NOTHING YET", waiting: "WAITING, not tested" }[got.result], seen: got.seen, red: got.result !== "pass" };
  });
  const strange = [...results.keys()].filter((name) => !cases.includes(name));
  return [...verdicts, ...strange.map((name) => ({ name, label: "UNKNOWN", seen: "reported, but verdict.mjs does not name it", red: true }))];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, file] = process.argv.slice(2);
  if (!file) throw new Error("usage: node verdict.mjs <split|full> <results.tsv>");
  const report = { headline: "", verdicts: judge(mode, readResults(readFileSync(file, "utf8"))) };
  tolerate(mode, report); // TEMPORARY: goes with tolerate.mjs
  const red = report.verdicts.filter((v) => v.red);
  const head = `${mode}: ${red.length} of ${report.verdicts.length} cases red${report.headline}`;
  const lines = report.verdicts.map((v) => `${v.label}: ${v.name}: ${v.seen}`);
  console.log([head, ...lines].join("\n"));
  for (const v of red) console.log(`::error::${mode}: ${v.label}: ${v.name}: ${v.seen}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${head}\n\n${lines.map((l) => `- ${l}\n`).join("")}\n`);
  process.exitCode = red.length ? 1 : 0;
}
