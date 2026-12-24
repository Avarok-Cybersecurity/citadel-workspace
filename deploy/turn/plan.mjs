#!/usr/bin/env node
/**
 * What setting up a relay would change, worked out here without logging in to it: every file
 * render.mjs and server/ give it, against what they gave it at a base revision, and what each
 * change makes install.sh do. `setup.sh <id> relay --dry-run` asks the server itself.
 *
 *   node plan.mjs <id> [--base <git-ref>] [--inventory <path>]
 *
 * --base is the revision the server was last set up from (default origin/master); --inventory
 * renders from another inventory (for example one that turns webtransport on) instead of ours.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "./render.mjs";

/** What install.sh does when a rendered file changes (install.sh and install-wt.sh decide; kept in step by test/plan.test.mjs). */
export const EFFECTS = {
  "turnserver.conf": "coturn restarts (calls on this server are cut; the other server takes new ones)",
  "nftables.conf": "the firewall is replaced, and dropped again in 5 minutes unless a new login gets through it",
  "52citadel-upgrades": "the security-update settings change",
  "ipv6-routes.conf": "networkd reloads the IPv6 routes",
  "upgrade-timer.conf": "the update timer restarts at its new hour",
  host: "the certificate's name changes",
  "usage.env": "the hourly usage report is told its new settings",
  "wt-edge.env": "the WebTransport edge (re)starts",
  "wt-ops.env": "the edge's heartbeat and certificate timers are told their settings",
  "wt-edge.service": "the WebTransport edge (re)starts",
  "wt-edge-previous-secret.conf": "while /etc/wt-edge/secret.previous exists, the edge (re)starts accepting pairing tokens under it",
};

/** `[{name, status, diff}]` for every name in either set: added, removed, changed or same. */
export function compare(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return names.map((name) => {
    const [a, b] = [before[name], after[name]];
    const status = a === undefined ? "added" : b === undefined ? "removed" : a === b ? "same" : "changed";
    return { name, status, diff: status === "same" ? "" : unified(name, a ?? "", b ?? "") };
  });
}

function unified(name, a, b) {
  const dir = mkdtempSync(join(tmpdir(), "citadel-plan-"));
  try {
    writeFileSync(join(dir, "a"), a);
    writeFileSync(join(dir, "b"), b);
    const out = spawnSync("diff", ["-u", "--label", `before/${name}`, "--label", `after/${name}`, join(dir, "a"), join(dir, "b")], { encoding: "utf8" });
    return out.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const readDir = (dir) => Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), "utf8")]));

/** The rendered files and server/ at `ref`, from git, rendered by that revision's own code. */
function atRevision(ref, id) {
  const root = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim();
  // Real, not through a link (macOS's /var): render.mjs runs only when it is the script named.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "citadel-plan-base-")));
  try {
    const archive = spawnSync("git", ["-C", root, "archive", ref, "deploy/turn"], { maxBuffer: 64 << 20 });
    if (archive.status !== 0) throw new Error(`git archive ${ref}: ${archive.stderr}`);
    spawnSync("tar", ["-x", "-C", dir], { input: archive.stdout });
    const out = join(dir, "out");
    mkdirSync(out);
    const r = spawnSync("node", [join(dir, "deploy/turn/render.mjs"), id, out], { encoding: "utf8" });
    if (r.status !== 0 || readdirSync(out).length === 0) throw new Error(`rendering ${id} at ${ref}: ${r.stderr || "nothing written"}`);
    return { rendered: readDir(out), server: readDir(join(dir, "deploy/turn/server")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function plan(id, { base, inventory }) {
  const before = atRevision(base, id);
  const rendered = compare(before.rendered, render(inventory, id));
  const prefixed = (files) => Object.fromEntries(Object.entries(files).map(([n, t]) => [`server/${n}`, t]));
  const server = compare(prefixed(before.server), prefixed(readDir(fileURLToPath(new URL("./server/", import.meta.url)))));
  const entry = inventory.servers.find((s) => s.id === id);
  const lines = [`# ${id}: what setup.sh would change, against ${base}`, ""];
  for (const { name, status } of [...rendered, ...server]) {
    if (status !== "same") lines.push(`- ${status}: ${name}${EFFECTS[name] ? ` — ${EFFECTS[name]}` : ""}`);
  }
  if (entry.webtransport) {
    const pin = JSON.parse(readFileSync(new URL("./wt-edge-release.json", import.meta.url), "utf8"));
    lines.push(`- the edge binary: ${pin.asset} ${pin.version}, sha256 ${pin.sha256 || "(not pinned yet: setup.sh refuses until it is)"}`);
    lines.push("- made once on the server, never shown: /etc/wt-edge/secret, the certificate's key; its request comes back for CI");
  }
  if (lines.length === 2) lines.push("- nothing");
  lines.push("", ...[...rendered, ...server].map((c) => c.diff).filter(Boolean));
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [id, ...rest] = process.argv.slice(2);
  const flag = (name, fallback) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : fallback);
  if (!id) throw new Error("usage: node plan.mjs <id> [--base <git-ref>] [--inventory <path>]");
  const inventory = JSON.parse(readFileSync(flag("--inventory", new URL("./inventory.json", import.meta.url)), "utf8"));
  console.log(plan(id, { base: flag("--base", "origin/master"), inventory }));
}
