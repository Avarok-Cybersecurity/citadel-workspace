/**
 * What `setup.sh <id> vpn-proof` would change, worked out here without logging in (plan.mjs
 * --vpn-proof): every file render-vpn-proof.mjs gives the server against what it gave at a base
 * revision, what each change makes install-vpn-proof.sh do, the pinned binary, the accepts it puts
 * into coturn's live table, and the switches it records and may change.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VPN_PROOF } from "./limits.mjs";
import { compare } from "./plan-compare.mjs";
import { renderVpnProof } from "./render-vpn-proof.mjs";

/** What install-vpn-proof.sh does when a rendered file changes (kept in step by test/plan-vpn-proof.test.mjs). */
export const VPN_EFFECTS = {
  "vpn-proof.toml": "the proof's agent restarts with its new start-up file",
  [`${VPN_PROOF.unit}.service`]: "the proof's agent restarts under its new unit",
  [`${VPN_PROOF.deregisterUnit}.service`]: "teardown's deregister of the staging account runs under it; nothing starts it before then",
  "vpn-proof.env": "the installer and the drop timer are told new names",
  "vpn-proof.nft": "the proof's own table is replaced in one transaction, before its accepts",
  "vpn-proof-turn.nft": "its tagged accepts in coturn's live table are taken out by handle and put in again",
  "vpn-proof-v6-guard.nft": "the IPv6 guard is replaced, if set-up has to turn host-wide IPv6 forwarding on",
  [`${VPN_PROOF.helper.unit}.service`]: "the client's helper restarts under its new unit, and the agent after it",
  "vpn-proof-targets.txt": "the client's tunnel carries routes to these addresses only; checked against the host's resolvers and SSH peers first",
  "vpn-proof-keep.txt": "the relay addresses the client checks still leave by its uplink once the tunnel is up",
};

/** The proof's files as `ref`'s own code rendered them from `ref`'s inventory; none if it had no proof. */
export function atRevision(ref, id, { workspaceServer, targets }) {
  const root = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "citadel-plan-proof-")));
  try {
    const archive = spawnSync("git", ["-C", root, "archive", ref, "deploy/turn", "deploy/profiles"], { maxBuffer: 64 << 20 });
    if (archive.status !== 0) throw new Error(`git archive ${ref}: ${archive.stderr}`);
    spawnSync("tar", ["-x", "-C", dir], { input: archive.stdout });
    const script = join(dir, "deploy/turn/render-vpn-proof.mjs");
    const out = join(dir, "out");
    mkdirSync(out);
    const args = [script, id, out, "--workspace-server", workspaceServer, ...(targets === undefined ? [] : ["--targets", targets])];
    const r = spawnSync("node", args, { encoding: "utf8" });
    if (r.status !== 0) return { files: {}, note: `nothing at ${ref} (${(r.stderr.match(/Error: (.*)/) ?? [, "no renderer"])[1]})` };
    return { files: Object.fromEntries(readdirSync(out).map((n) => [n, readFileSync(join(out, n), "utf8")])), note: "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const planVpnProof = (id, { base, inventory, ...given }) => formatPlan(id, base, atRevision(base, id, given), inventory, given);

/** The plan's text from what `base` gave (`{files, note}`) and what `inventory` gives now. */
export function formatPlan(id, base, before, inventory, given) {
  const after = renderVpnProof(inventory, id, given);
  const changes = compare(before.files, after);
  const pin = JSON.parse(readFileSync(new URL("./vpn-proof-release.json", import.meta.url), "utf8"));
  const entry = inventory.servers.find((s) => s.id === id).vpn_proof;
  const lines = [`# ${id}: what setup.sh ${id} vpn-proof would change, against ${base}`, ""];
  if (before.note) lines.push(`- before: ${before.note}`);
  for (const { name, status } of changes) if (status !== "same") lines.push(`- ${status}: ${name} — ${VPN_EFFECTS[name]}`);
  lines.push(`- the agent: ${pin.asset} (${pin.features}), sha256 ${/^[0-9a-f]{64}$/.test(pin.sha256) ? pin.sha256 : `${pin.sha256}: setup.sh refuses until it is pinned`}`);
  lines.push(`- coturn's live table gains, tagged "${VPN_PROOF.comment}", after the proof's own table exists:`);
  for (const rule of after["vpn-proof-turn.nft"].split("\n").filter((l) => /^(insert|add) rule/.test(l))) lines.push(`    ${rule}`);
  lines.push(`- its own user ${VPN_PROOF.user}, unit ${VPN_PROOF.unit}, drop timer citadel-vpn-proof-drop (${VPN_PROOF.dropMinutes} min)`);
  if (entry.role === "client") {
    lines.push(`- its own helper ${VPN_PROOF.helper.unit} (${pin.helper_asset}, sha256 ${pin.helper_sha256}), admitting only ${VPN_PROOF.user} running the proof's agent`);
    lines.push("- the tunnel carries, as host routes and nothing else (no default route, no DNS change):");
    for (const a of after["vpn-proof-targets.txt"].trim().split("\n")) lines.push(`    ${a}`);
  }
  if (entry.role === "exit") {
    lines.push("- recorded once, on the server, before anything changes: every net.ipv4/ipv6 forwarding, force_forwarding and accept_ra value");
    lines.push(`- IPv6 forwarding: per device if the kernel has force_forwarding; otherwise accept_ra 1 -> 2 on ${entry.uplink}, the guard, then net.ipv6.conf.all.forwarding 0 -> 1; all put back on --remove`);
  }
  lines.push("- made on the server, never shown: the account's password (from VPN_PROOF_PASSWORD_<ID>)");
  lines.push("", ...changes.map((c) => c.diff).filter(Boolean));
  return lines.join("\n");
}
