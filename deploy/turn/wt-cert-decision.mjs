#!/usr/bin/env node
/**
 * Which relays' edge certificates CI issues now (.github/workflows/wt-edge-certs.yml): a server
 * whose entry turns webtransport on, whose certificate request is committed (setup.sh <id> wt),
 * and whose certificate -- the committed one, or one waiting in the renewal branch -- is missing
 * or has fewer than RENEW_BELOW_DAYS left. Let's Encrypt allows 5 certificates a week for one name;
 * counting the waiting one means an unmerged renewal is never issued twice.
 *
 *   node wt-cert-decision.mjs --renew-below-days 30 [--pending <dir of <id>.crt.pem>]
 *
 * Prints the ids to issue, space-separated (empty: none), and writes `issue=` and `action=`
 * (issue|nothing: scripts/lib/certificate-issuance-coverage.mjs requires certbot gated on it) to
 * $GITHUB_OUTPUT.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DAY = 86400;

/**
 * `servers`: `[{id, webtransport, csr: bool, notAfter: [unix s | null, ...]}]` where notAfter lists
 * the committed and the waiting certificate's ends (null when absent). Returns `[{id, action, why}]`.
 */
export function decide(servers, { nowS, renewBelowDays }) {
  if (!Number.isInteger(renewBelowDays) || renewBelowDays < 1 || renewBelowDays > 60) throw new Error("renew-below-days is 1 to 60");
  return servers
    .filter((s) => s.webtransport)
    .map(({ id, csr, notAfter }) => {
      if (!csr) return { id, action: "wait", why: "no certificate request is committed yet (setup.sh <id> wt)" };
      const latest = Math.max(...notAfter.map((t) => t ?? 0));
      const left = Math.floor((latest - nowS) / DAY);
      if (latest === 0) return { id, action: "issue", why: "it has no certificate" };
      if (left < renewBelowDays) return { id, action: "issue", why: `${left} days left` };
      return { id, action: "keep", why: `${left} days left` };
    });
}

function notAfterOf(path) {
  if (!existsSync(path)) return null;
  const r = spawnSync("openssl", ["x509", "-in", path, "-noout", "-enddate"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${path} is not a certificate`);
  return Math.floor(Date.parse(r.stdout.trim().split("=")[1]) / 1000);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const dir = new URL("./wt-certs/", import.meta.url).pathname;
  const pending = flag("--pending");
  const { servers } = JSON.parse(readFileSync(new URL("./inventory.json", import.meta.url), "utf8"));
  const decisions = decide(
    servers.map(({ id, webtransport }) => ({
      id,
      webtransport,
      csr: existsSync(join(dir, `${id}.csr.pem`)),
      notAfter: [notAfterOf(join(dir, `${id}.crt.pem`)), pending ? notAfterOf(join(pending, `${id}.crt.pem`)) : null],
    })),
    { nowS: Math.floor(Date.now() / 1000), renewBelowDays: Number(flag("--renew-below-days")) },
  );
  for (const d of decisions) console.error(`${d.id}: ${d.action} (${d.why})`);
  const issue = decisions.filter((d) => d.action === "issue").map((d) => d.id).join(" ");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `issue=${issue}\naction=${issue === "" ? "nothing" : "issue"}\n`);
  console.log(issue);
}
