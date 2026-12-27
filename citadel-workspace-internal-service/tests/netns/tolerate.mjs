/**
 * TEMPORARY. The whole tolerance of the full-tunnel test: the cases expected.json names may
 * fail, prove nothing or wait without making the run red, printed as what they are and never as a pass.
 *
 * The change that makes the last of them pass ends it, in one commit:
 *   1. delete expected.json, tolerate.mjs, tolerate.test.mjs, scripts/check-vpn-full-tunnel-is-proved.mjs,
 *      its test in scripts/lib, the step of validate.yml that runs both, and
 *      .github/workflows/vpn-release-lock.yml;
 *   2. delete the two lines of verdict.mjs marked TEMPORARY. From then on any failure is red, and
 *      so is a case that waits;
 *   3. make it required: in .github/workflows/validate.yml add the job
 *          vpn-full-tunnel:
 *            needs: [fast-gates]
 *            uses: ./.github/workflows/vpn-full-tunnel.yml
 *      and `- vpn-full-tunnel` to the `needs` of `all-green`, whose "Validation passed" is the check
 *      master requires; and delete `push` from vpn-full-tunnel.yml's `on`, which would run it twice.
 * full-tunnel.test.mjs already holds verdict.mjs to that end state, with no tolerance.
 */
import { readFileSync } from "node:fs";

export const readExpected = () => {
  const { $comment: _, ...cases } = JSON.parse(readFileSync(new URL("./expected.json", import.meta.url), "utf8"));
  return cases;
};

export function headline(expected) {
  const count = (is) => Object.values(expected).filter((c) => c.is === is).length;
  const [known, unproven, waiting] = [count("known-failure"), count("unproven"), count("waiting")];
  return `${known} known failures, ${unproven} proving nothing yet, ${waiting} waiting${known + unproven + waiting ? ": THE VPN MUST NOT BE RELEASED" : ""}`;
}

/** Changes `report` in place: the verdicts of the cases `expected` names, and the headline. */
export function tolerate(mode, report, expected = readExpected()) {
  const found = new Map(report.verdicts.map((v) => [v.name, v]));
  for (const [name, { run = "full", is, why }] of Object.entries(expected)) {
    if (!["known-failure", "unproven", "waiting"].includes(is) || !why) throw new Error(`expected.json: ${name} is not a known failure, unproven or waiting, with its reason`);
    if (!["full", "split", "restarts"].includes(run)) throw new Error(`expected.json: ${name} is in no run ${run}`);
    if (run !== mode) continue;
    const v = found.get(name);
    if (!v) throw new Error(`expected.json names ${name}, which is no case of verdict.mjs's ${run} run`);
    if (is === "known-failure" && v.label === "FAIL") Object.assign(v, { label: "KNOWN FAILURE, blocks the release", seen: `${v.seen} [${why}]`, red: false });
    else if ((is === "waiting" && v.label.startsWith("WAITING")) || (is === "unproven" && v.label === "PROVES NOTHING YET")) Object.assign(v, { seen: `${v.seen} [${why}]`, red: false });
    else if (v.label === "PASS") Object.assign(v, { label: "PASSES NOW", seen: `${v.seen}: delete its line in expected.json so it can never fail again`, red: true });
  }
  report.headline = `; ${headline(expected)}`;
}
