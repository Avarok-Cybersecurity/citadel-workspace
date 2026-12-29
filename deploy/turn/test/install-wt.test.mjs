/**
 * install-wt.sh --dry-run, run here as an ordinary user: it must say what it would do and do none
 * of it (any real step needs root and would fail), and refuse a binary the pin does not name.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { render } from "../render.mjs";
import { inventory } from "./coturn.mjs";

const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** setup.sh's directory as the server receives it, with a stand-in binary pinned by `sha256`. */
function staged({ pinned = true, tampered = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "citadel-wt-setup-"));
  made.push(dir);
  const i = inventory();
  i.servers[0].webtransport = true;
  for (const [name, text] of Object.entries(render(i, "turn1"))) writeFileSync(join(dir, name), text);
  const server = new URL("../server/", import.meta.url);
  for (const name of readdirSync(server)) copyFileSync(new URL(name, server), join(dir, name));
  writeFileSync(join(dir, "citadel-wt-edge"), "a stand-in for the edge binary\n");
  const sha = execFileSync("openssl", ["dgst", "-sha256", "-r", join(dir, "citadel-wt-edge")], { encoding: "utf8" }).split(" ")[0];
  const pin = JSON.parse(readFileSync(new URL("../wt-edge-release.json", import.meta.url), "utf8"));
  writeFileSync(join(dir, "wt-edge-release.json"), JSON.stringify({ ...pin, sha256: pinned ? (tampered ? "0".repeat(64) : sha) : "" }));
  return dir;
}

const dryRun = (dir) => spawnSync("bash", [join(dir, "install-wt.sh"), "--dry-run"], { encoding: "utf8" });

test("a dry run names every change and makes none", { skip: process.getuid?.() === 0 && "run as root, a real step would succeed" }, () => {
  const r = dryRun(staged());
  assert.equal(r.status, 0, r.stderr);
  for (const said of [
    "would update /opt/citadel-wt-edge/0.1.0/citadel-wt-edge",
    "would update /etc/wt-edge/edge.env",
    "would update /etc/systemd/system/wt-edge.service",
    "would update /etc/systemd/system/wt-status.timer",
    "would run: systemctl restart wt-edge",
    "+EDGE_HOST=turn1.wt.avarok.net",
  ]) assert.ok(r.stdout.includes(said), `${said}\n---\n${r.stdout}`);
  assert.match(r.stdout, /would run: sh -c umask 077; openssl rand -hex 32 > \/etc\/wt-edge\/secret/);
  // The edge runs as wt-edge, so its key must be group-readable; every run says so, which also
  // repairs a key an earlier run left owner-only.
  assert.ok(r.stdout.includes("would run: chmod 640 /etc/wt-edge/tls/privkey.pem"), r.stdout);
  for (const path of ["/etc/wt-edge", "/opt/citadel-wt-edge"]) assert.equal(existsSync(path), false, path);
});

test("a binary the pin does not name is refused before anything, even in a dry run", () => {
  const r = dryRun(staged({ tampered: true }));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not the pinned 0{64}/);
  assert.doesNotMatch(r.stdout, /would/);
});

test("nothing installs before a release is pinned", () => {
  const r = dryRun(staged({ pinned: false }));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pins no sha256/);
});

// Why the chmod: OpenSSL 3 writes a private key 0600 whatever the umask, so `umask 027` alone
// left turn1's edge unable to read its key (Permission denied, a restart loop).
test("openssl writes a new private key owner-only, whatever the umask", () => {
  const dir = mkdtempSync(join(tmpdir(), "wt-key-"));
  const key = join(dir, "privkey.pem");
  execFileSync("sh", ["-c", `umask 027; openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out ${key}`]);
  const mode = statSync(key).mode & 0o777;
  rmSync(dir, { recursive: true, force: true });
  assert.equal(mode, 0o600);
});

const DROP_IN = "/etc/systemd/system/wt-edge.service.d/previous-secret.conf";

test("during a rotation the previous secret is loaded, and otherwise not", { skip: process.getuid?.() === 0 && "run as root, a real step would succeed" }, () => {
  const settled = dryRun(staged());
  assert.equal(settled.status, 0, settled.stderr);
  assert.ok(!settled.stdout.includes(DROP_IN), settled.stdout);

  // The drop-in names where the previous secret is; staged here at a file this user can make.
  const dir = staged();
  const previous = join(dir, "secret.previous");
  writeFileSync(previous, `${"f".repeat(64)}\n`);
  const dropIn = join(dir, "wt-edge-previous-secret.conf");
  writeFileSync(dropIn, readFileSync(dropIn, "utf8").replaceAll("/etc/wt-edge/secret.previous", previous));
  const rotating = dryRun(dir);
  assert.equal(rotating.status, 0, rotating.stderr);
  assert.ok(rotating.stdout.includes(`would update ${DROP_IN}`), rotating.stdout);
  assert.ok(rotating.stdout.includes("would run: systemctl restart wt-edge"), rotating.stdout);
  assert.ok(!rotating.stdout.includes("f".repeat(64)), "the secret is never shown");
});
