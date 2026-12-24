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
  "vpn-proof.env": "the installer and the drop timer are told new names",
  "vpn-proof.nft": "the proof's own table is replaced in one transaction, before its accepts",
  "vpn-proof-turn.nft": "its tagged accepts in coturn's live table are taken out by handle and put in again",
  "vpn-proof-v6-guard.nft": "the IPv6 guard is replaced, if set-up has to turn host-wide IPv6 forwarding on",
};

/** The proof's files as `ref`'s own code rendered them from `ref`'s inventory; none if it had no proof. */
export function atRevision(ref, id, workspaceServer) {
  const root = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "citadel-plan-proof-")));
  try {
    const archive = spawnSync("git", ["-C", root, "archive", ref, "deploy/turn", "deploy/profiles"], { maxBuffer: 64 << 20 });
    if (archive.status !== 0) throw new Error(`git archive ${ref}: ${archive.stderr}`);
    spawnSync("tar", ["-x", "-C", dir], { input: archive.stdout });
    const script = join(dir, "deploy/turn/render-vpn-proof.mjs");
    const out = join(dir, "out");
    mkdirSync(out);
    const r = spawnSync("node", [script, id, out, "--workspace-server", workspaceServer], { encoding: "utf8" });
    if (r.status !== 0) return { files: {}, note: `nothing at ${ref} (${(r.stderr.match(/Error: (.*)/) ?? [, "no renderer"])[1]})` };
    return { files: Object.fromEntries(readdirSync(out).map((n) => [n, readFileSync(join(out, n), "utf8")])), note: "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const planVpnProof = (id, { base, inventory, workspaceServer }) =>
  formatPlan(id, base, atRevision(base, id, workspaceServer), inventory, workspaceServer);

/** The plan's text from what `base` gave (`{files, note}`) and what `inventory` gives now. */
export function formatPlan(id, base, before, inventory, workspaceServer) {
  const after = renderVpnProof(inventory, id, workspaceServer);
  const changes = compare(before.files, after);
  const pin = JSON.parse(readFileSync(new URL("./vpn-proof-release.json", import.meta.url), "utf8"));
  const entry = inventory.servers.find((s) => s.id === id).vpn_proof;
  const lines = [`# ${id}: what setup.sh ${id} vpn-proof would change, against ${base}`, ""];
  if (before.note) lines.push(`- before: ${before.note}`);
  for (const { name, status } of changes) if (status !== "same") lines.push(`- ${status}: ${name} — ${VPN_EFFECTS[name]}`);
  lines.push(`- the agent: ${pin.asset} (${pin.features}), sha256 ${/^[0-9a-f]{64}$/.test(pin.sha256) ? pin.sha256 : `${pin.sha256}: setup.sh refuses until it is pinned`}`);
  lines.push(`- coturn's live table gains, tagged "${VPN_PROOF.comment}", after the proof's own table exists:`);
  for (const rule of after["vpn-proof-turn.nft"].split("\n").filter((l) => /^(insert|add) rule/.test(l))) lines.push(`    ${rule}`);
  lines.push(`- its own user ${VPN_PROOF.user}, unit ${VPN_PROOF.unit}, drop timer citadel-vpn-proof-drop (${VPN_PROOF.dropMinutes} min), UDP ${entry.port}`);
  if (entry.role === "exit") {
    lines.push("- recorded once, on the server, before anything changes: every net.ipv4/ipv6 forwarding, force_forwarding and accept_ra value");
    lines.push(`- IPv6 forwarding: per device if the kernel has force_forwarding; otherwise accept_ra 1 -> 2 on ${entry.uplink}, the guard, then net.ipv6.conf.all.forwarding 0 -> 1; all put back on --remove`);
  }
  lines.push("- made on the server, never shown: the account's password (from VPN_PROOF_PASSWORD_<ID>)");
  lines.push("", ...changes.map((c) => c.diff).filter(Boolean));
  return lines.join("\n");
}
