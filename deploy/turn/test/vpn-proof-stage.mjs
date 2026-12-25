/**
 * setup.sh's staging directory on a stub host (stub-host.mjs), for install-vpn-proof.sh's tests:
 * the rendered files, the scripts, stand-in binaries the staged record pins (or not), and the
 * host's record, library and /proc/sys moved into scratch directories.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { renderVpnProof } from "../render-vpn-proof.mjs";
import { fakeProcSys, proofInventory, TARGETS, WORKSPACE } from "./vpn-proof-fixture.mjs";
import { stubHost } from "./stub-host.mjs";

export const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
export const SERVER = new URL("../server/", import.meta.url);
export const SCRIPT = readFileSync(new URL("install-vpn-proof.sh", SERVER), "utf8");
export const CLIENT_SCRIPT = readFileSync(new URL("vpn-proof-client.sh", SERVER), "utf8");

/** setup.sh's staging directory for `id`, with a stand-in binary the staged record pins (or not). */
export function staged(id, { pin = "match", helperPin = "match", procSys = fakeProcSys(), record, resolv = "nameserver 127.0.0.53\n", registered = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-stage-"));
  const state = mkdtempSync(join(tmpdir(), "vpn-proof-state-"));
  made.push(dir, state, procSys);
  for (const [name, text] of Object.entries(renderVpnProof(proofInventory(), id, id === "turn1" ? { workspaceServer: WORKSPACE } : { workspaceServer: WORKSPACE, targets: TARGETS }))) writeFileSync(join(dir, name), text);
  for (const name of ["install-vpn-proof.sh", "vpn-proof-sysctl.sh", "vpn-proof-client.sh", "vpn-proof-untouched.sh", "vpn-proof-udp.py", "put.sh"]) copyFileSync(new URL(name, SERVER), join(dir, name));
  // Where the host keeps its record and library, moved into a scratch directory; /proc/sys too.
  const env = readFileSync(join(dir, "vpn-proof.env"), "utf8")
    .replace("PROC_SYS=/proc/sys", `PROC_SYS=${procSys}`)
    .replace(/^LIB=.*$/m, `LIB=${state}/lib`)
    .replace(/^RECORD_DIR=.*$/m, `RECORD_DIR=${state}`)
    .replace(/^STATE=.*$/m, `STATE=${state}/agent`)
    .replace("RESOLV_CONF=/etc/resolv.conf", `RESOLV_CONF=${state}/resolv.conf`);
  writeFileSync(join(state, "resolv.conf"), resolv);
  writeFileSync(join(dir, "vpn-proof.env"), env);
  if (record) writeFileSync(join(state, "sysctl.before"), record);
  // The agent's store holds the account it registered (its data dir is not empty).
  if (registered) { mkdirSync(join(state, "agent")); writeFileSync(join(state, "agent", "account"), "a stand-in\n"); }
  const standIn = (name) => {
    writeFileSync(join(dir, name), `a stand-in for ${name}\n`);
    return execFileSync("openssl", ["dgst", "-sha256", "-r", join(dir, name)], { encoding: "utf8" }).split(" ")[0];
  };
  const sha = standIn("citadel-vpn-proof-agent");
  const helperSha = standIn("citadel-vpn-proof-helper");
  const release = JSON.parse(readFileSync(new URL("../vpn-proof-release.json", import.meta.url), "utf8"));
  const sha256 = { match: sha, wrong: "0".repeat(64), unpinned: release.sha256 }[pin];
  writeFileSync(join(dir, "vpn-proof-release.json"), JSON.stringify({ ...release, version: "0.0.0-test", sha256, helper_sha256: helperPin === "match" ? helperSha : release.helper_sha256 }));
  return { dir, procSys, state };
}

/** What the script itself says: its lines without the differences it shows of files it would install. */
export const said = (out) => out.split("\n").filter((l) => !/^([-+@ ]|--- |\+\+\+ )/.test(l)).join("\n");
export const run = (dir, host, present, ...args) => runWith({}, dir, host, present, ...args);
export const runWith = (extra, dir, host, present, ...args) =>
  spawnSync("bash", [join(dir, "install-vpn-proof.sh"), ...args], { encoding: "utf8", env: host.env(present, extra) });
export const newHost = () => {
  const host = stubHost();
  made.push(host.bin);
  return host;
};
export const inOrder = (text, ...parts) => {
  let at = -1;
  for (const part of parts) {
    const next = text.indexOf(part, at + 1);
    assert.ok(next > at, `${part}\n--- not after the previous step in ---\n${text}`);
    at = next;
  }
};

