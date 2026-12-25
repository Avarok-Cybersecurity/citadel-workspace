/**
 * Each gate's negative control, against the real portolan and a scratch copy of the repository's
 * sources and portolan inputs: the copy checks clean, each edit below makes exactly its gate fail
 * at the edited file, and the restored copy is byte-identical and checks clean again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portolanBinary, runPortolan } from "./portolan-binary.mjs";
import { gateOf } from "./portolan-gates.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = portolanBinary(ROOT);

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0").filter(Boolean)
  .filter((f) => /\.(rs|ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(f) || /^(portolan\.toml|deploy\/(ports|profiles|contract\/environments)\/|deploy\/tenant-worker\/wrangler\.toml$)/.test(f));
const scratch = mkdtempSync(join(tmpdir(), "portolan-controls-"));
for (const f of files) {
  mkdirSync(dirname(join(scratch, f)), { recursive: true });
  cpSync(join(ROOT, f), join(scratch, f));
}
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const check = () => {
  const r = runPortolan(bin, ["check", "--root", scratch, "--format", "json"], scratch);
  return { status: r.status, found: JSON.parse(r.stdout).diagnostics.map((d) => [gateOf(d.code, d.primary.file), d.code, d.primary.file]) };
};

/** Applies `edit` to `file`, returns what check found, and proves the restore. */
function control(file, edit) {
  const path = join(scratch, file);
  const before = readFileSync(path);
  const after = edit(before.toString("utf8"));
  assert.notEqual(after, before.toString("utf8"), `the control on ${file} changed nothing`);
  writeFileSync(path, after);
  try {
    return check();
  } finally {
    writeFileSync(path, before);
    assert.ok(readFileSync(path).equals(before), `${file} was not restored`);
  }
}

test("the scratch copy checks clean before and after the controls", () => {
  assert.deepEqual(check(), { status: 0, found: [] });
});

test("G1: a vendor host in kernel code fails; the same text in a comment does not", () => {
  const file = "citadel-workspace-server-kernel/src/kernel/ice_servers.rs";
  const got = control(file, (s) => `${s}\npub const VERIFY: &str = "https://challenges.cloudflare.com/turnstile/v0/siteverify";\n`);
  assert.deepEqual(got, { status: 1, found: [["G1", "P0401", file]] });
  assert.deepEqual(control(file, (s) => `${s}\n// https://challenges.cloudflare.com/turnstile/v0/siteverify\n`), { status: 0, found: [] });
});

test("G2: a Cloudflare request header read in a control module that is no adapter fails", () => {
  const file = "deploy/tenant-worker/control/http.mjs";
  const got = control(file, (s) => `${s}\nexport const callerIp = (request) => request.headers.get("cf-connecting-ip");\n`);
  assert.deepEqual(got, { status: 1, found: [["G2", "P0401", file]] });
});

test("G3: a deployment's host written in UI code fails", () => {
  const file = "citadel-workspaces/src/lib/onboarding/slug.ts";
  const got = control(file, (s) => `${s}\nexport const STAGING_HOST = "staging.avarok.net";\n`);
  assert.deepEqual(got, { status: 1, found: [["G3", "P0402", file]] });
});

test("G5: a profile missing a required parameter fails, and so does a hand edit to a rendered var", () => {
  const profile = control("deploy/profiles/staging.toml", (s) => s.replace("params = { credential_ttl_secs = 3600 }\n", ""));
  assert.equal(profile.status, 1);
  // The profile is refused, and so is the render that reads the missing value; both are G5.
  assert.deepEqual(profile.found, [["G5", "P0302", "deploy/profiles/staging.toml"], ["G5", "P0502", "portolan.toml"]]);
  const stun = 'STUN_SERVERS = "stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302"';
  const rendered = control("deploy/tenant-worker/wrangler.toml", (s) => {
    const at = s.lastIndexOf(stun); // [env.staging.vars] comes after the production [vars]
    return `${s.slice(0, at)}STUN_SERVERS = "stun.cloudflare.com:3478"${s.slice(at + stun.length)}`;
  });
  assert.deepEqual(rendered, { status: 1, found: [["G5", "P0501", "portolan.toml"]] });
});

test("the scratch copy checks clean after every control was restored", () => {
  assert.deepEqual(check(), { status: 0, found: [] });
});
