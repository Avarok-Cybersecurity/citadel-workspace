/** A create needs the profiles master's unattended delete reads. On real repositories: git is what is asked. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { requireMastersProfiles } from "../profiles.mjs";

// Run by a git hook, this process is told of the hook's own repository.
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
const dir = mkdtempSync(join(tmpdir(), "vpn-proof-profiles-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const [master, here] = ["master", "here"].map((d) => join(dir, d));
const PROFILES = ["production", "staging"].map((n) => `deploy/profiles/${n}.toml`);

function git(at, ...args) {
  const r = spawnSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@example.net", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
}

test("both profiles must be master's as it is now; a change here or there is named and refused", () => {
  mkdirSync(join(master, "deploy/profiles"), { recursive: true });
  git(master, "init", "-q", "-b", "master");
  for (const p of PROFILES) writeFileSync(join(master, p), "1");
  git(master, "add", ".");
  git(master, "commit", "-qm", "1");
  git(dir, "clone", "-q", master, "here");
  assert.doesNotThrow(() => requireMastersProfiles(here));
  for (const p of PROFILES) {
    writeFileSync(join(here, p), "2");
    assert.throws(() => requireMastersProfiles(here), new RegExp(`not the same as on master.*${p}$`));
    git(here, "commit", "-qam", "changed here");
    assert.throws(() => requireMastersProfiles(here), new RegExp(`not the same as on master.*${p}$`));
    writeFileSync(join(here, p), "1");
  }
  git(here, "commit", "-qam", "as master again");
  writeFileSync(join(master, PROFILES[1]), "3");
  git(master, "commit", "-qam", "master moved");
  assert.throws(() => requireMastersProfiles(here), new RegExp(PROFILES[1]));
});

test("a master that cannot be asked is a refusal", () => {
  git(here, "remote", "set-url", "origin", join(dir, "nowhere"));
  assert.throws(() => requireMastersProfiles(here), /nothing was made: git fetch/);
});

test("a create checks the real profiles unless told otherwise, before anything else", async () => {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), "#!/bin/sh\necho \"asked for $3\" >&2; exit 1\n", { mode: 0o755 });
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "create", "--target", "vpn-proof"], { encoding: "utf8", env: { PATH: `${bin}:/bin` } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing was made: git fetch: asked for fetch/);
  assert.doesNotMatch(r.stdout, /API|NOTE/);
});
