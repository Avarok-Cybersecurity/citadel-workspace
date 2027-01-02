#!/usr/bin/env node
/**
 * Judges one run of full-tunnel.sh, restarted-agent.sh, own-traffic.sh, own-server.sh, lent-line.sh or carrier-line.sh: every case below must be reported, and must have passed. A
 * case that failed, waited, is missing or is not named here makes the run red. So does one that
 * is unproven: nothing leaked, but nothing that may flow was seen flowing either.
 *
 *   node verdict.mjs <split|full|included|own-server|own-server-included|own-server-records|lent|carrier|restarts> <results.tsv>     each line: <case> TAB <pass|fail|unproven|waiting> TAB <what was seen>
 */
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const STUN_QUIET = "the-listed-stun-servers-are-asked-nothing-while-the-vpn-is-on";
const BOTH = [
  "a-self-hosted-server-offers-its-own-relay", "traffic-after-60s", "workspace-after-60s", "new-direct-path-to-a-third-peer",
  "reconnects-to-the-server-by-name", "traffic-after-the-reconnect", "agents-own-traffic-stays-outside", "leak-check-sees-a-planted-leak",
  STUN_QUIET,
];
const OWN_SERVER = [
  "traffic-leaves-from-the-workspaces-own-server", "the-way-to-the-server-stays-outside-its-own-tunnel", "nothing-goes-round-a-tunnel-through-the-own-server",
  "the-metadata-address-stays-closed-with-private-ones-open", "a-member-that-comes-back-is-served-again", "a-member-who-may-not-use-it-any-more-is-ended-at-once",
  "a-member-who-may-use-it-again-is-served-again", "a-server-that-restarts-blocks-its-member-and-comes-back", "with-its-sockets-unbound-the-way-goes-into-the-tunnel",
  "another-account-of-the-same-person-still-reaches-its-server", "a-member-whose-agent-starts-again-has-its-vpn-back",
];
export const CASES = {
  split: [...BOTH, "a-peer-that-restarted-connects-again"],
  full: [...BOTH, "nothing-else-leaves", "an-ordinary-lookup-goes-through-the-tunnel", "the-agent-asks-the-old-resolver-nothing", "nothing-else-reaches-the-servers-address",
    "no-lookup-leaves-while-the-server-is-out-of-reach", "no-lookup-leaves-while-the-agent-starts-again", "an-agent-started-under-the-block-finds-its-server",
    "no-lookup-leaves-while-the-exit-is-gone", "no-lookup-leaves-while-the-exit-is-gone-in-use", "traffic-over-a-relay-and-back-to-direct",
    "a-relay-that-works-is-kept-with-a-good-direct-line", "a-person-who-picks-the-direct-line-gets-it",
    "a-relay-that-takes-no-more-is-left-for-the-direct-line", "nothing-leaves-while-the-line-changes"],
  included: [STUN_QUIET, "a-contact-is-reached-and-sent-nothing-outside-the-tunnel", "what-the-tunnel-runs-over-stays-outside", "a-contact-is-sent-nothing-outside-while-blocked"],
  "own-server": OWN_SERVER,
  "own-server-included": OWN_SERVER,
  "own-server-records": [
    "a-server-that-keeps-records-is-used-only-once-they-are-agreed-to", "the-server-keeps-the-members-connections-as-agreed",
    "a-member-whose-agent-starts-again-has-its-vpn-back", "records-go-on-after-the-members-agent-starts-again",
    "a-server-that-restarts-blocks-its-member-and-comes-back", "records-go-on-after-the-server-starts-again",
    "a-member-who-turns-records-off-is-carried-and-not-recorded",
  ],
  lent: [
    "between-two-homes-traffic-leaves-from-the-lender", "the-two-homes-talk-directly-and-the-page-says-so", "the-lenders-own-traffic-goes-on",
    "nothing-of-the-borrower-goes-round-the-lent-line", "the-lenders-home-is-closed-to-the-borrower", "one-person-gets-no-more-than-the-lender-gives",
    "with-no-way-between-the-homes-a-relay-carries-it", "a-relay-that-works-is-kept-and-the-next-connection-is-direct",
    "a-lender-who-stops-is-obeyed-at-once-and-the-borrower-is-told",
    "the-borrower-is-blocked-and-not-let-out-as-itself", "the-lenders-computer-is-as-it-was", "lent-again-it-carries-again", "a-lender-whose-agent-dies-lends-nothing",
    "a-lender-whose-agent-starts-again-lends-again", "a-borrower-whose-agent-starts-again-has-its-vpn-back",
  ],
  carrier: [
    "with-no-relay-the-borrower-behind-the-carrier-is-told-why", "with-relays-closed-to-vpn-the-borrower-behind-the-carrier-is-told-why",
    "a-relay-carries-the-line-lent-behind-the-same-carrier", "the-page-says-the-line-behind-the-carrier-is-relayed",
    "nothing-goes-round-the-line-lent-behind-the-carrier", "a-carrier-that-changes-its-address-is-survived-with-nobody-signing-in",
    "nothing-leaves-while-the-carriers-address-changes", "records-go-on-under-the-carriers-new-address",
  ],
  restarts: [
    ...["with-a-start-up-file", "from-the-page"].flatMap((by) => [
      `a-killed-agents-block-stays-${by}`, `a-stopped-agents-block-stays-${by}`, `an-agent-started-under-its-block-brings-the-vpn-back-${by}`,
      `an-agent-that-goes-on-under-its-block-brings-the-vpn-back-${by}`, `turned-off-with-the-command-after-a-kill-it-stays-off-${by}`,
      `turned-off-with-the-command-beside-a-stopped-agent-it-stays-off-${by}`,
      `turned-off-with-the-command-beside-an-agent-killed-while-stopped-it-stays-off-${by}`]),
    "a-block-whose-agent-is-long-gone-ends-with-the-command", "turned-on-with-the-command-the-next-start-has-its-vpn", "without-the-kill-switch-a-killed-agents-vpn-comes-back-too",
  ],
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
  if (!file) throw new Error("usage: node verdict.mjs <split|full|included|own-server|own-server-included|own-server-records|lent|carrier|restarts> <results.tsv>");
  const verdicts = judge(mode, readResults(readFileSync(file, "utf8")));
  const red = verdicts.filter((v) => v.red);
  const head = `${mode}: ${red.length} of ${verdicts.length} cases red`;
  const lines = verdicts.map((v) => `${v.label}: ${v.name}: ${v.seen}`);
  console.log([head, ...lines].join("\n"));
  for (const v of red) console.log(`::error::${mode}: ${v.label}: ${v.name}: ${v.seen}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${head}\n\n${lines.map((l) => `- ${l}\n`).join("")}\n`);
  process.exitCode = red.length ? 1 : 0;
}
