/** Which certificate a relay's edge installs (server/wt-edge-ops.py check): its own, public, fresh. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "citadel-wt-cert-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const at = (name) => join(dir, name);
const ssl = (...args) => execFileSync("openssl", args, { stdio: ["ignore", "pipe", "ignore"] });
const HOST = "turn1.wt.avarok.net";
const key = (name) => ssl("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-out", at(name));

// A stand-in public authority, and the CA file the relay trusts (its system bundle in production).
key("ca.key");
ssl("req", "-x509", "-new", "-key", at("ca.key"), "-days", "30", "-subj", "/CN=Test Authority", "-addext", "basicConstraints=critical,CA:true", "-addext", "keyUsage=critical,keyCertSign", "-out", at("ca.pem"));
key("own.key");
key("other.key");

/** A certificate for `keyName` naming `names`, issued by the authority (or self-signed) for `days`. */
function issue(out, { keyName = "own.key", names = [HOST], days = 60, selfSigned = false } = {}) {
  ssl("req", "-new", "-key", at(keyName), "-subj", `/CN=${names[0]}`, "-out", at(`${out}.csr`));
  writeFileSync(at(`${out}.ext`), `subjectAltName=${names.map((n) => `DNS:${n}`).join(",")}\nextendedKeyUsage=serverAuth\n`);
  const signer = selfSigned ? ["-signkey", at(keyName)] : ["-CA", at("ca.pem"), "-CAkey", at("ca.key"), "-CAcreateserial"];
  ssl("x509", "-req", "-in", at(`${out}.csr`), ...signer, "-days", String(days), "-extfile", at(`${out}.ext`), "-out", at(out));
  return at(out);
}

const check = (cert, installed) => {
  const args = [new URL("../server/wt-edge-ops.py", import.meta.url).pathname, "check", cert, at("own.key"), HOST, at("ca.pem"), ...(installed ? [installed] : [])];
  const r = spawnSync("python3", args, { encoding: "utf8" });
  return { ok: r.status === 0, said: r.stdout.trim() || r.stderr.trim() };
};

test("its own name and key, from the authority, with time left, is installed", () => {
  assert.deepEqual(check(issue("good.pem")), { ok: true, said: "acceptable" });
});

test("anything else is refused, and says why", () => {
  const expiring = issue("expiring.pem", { days: 1 });
  // Checked in the second it was issued, a one-day certificate has exactly a day left, which
  // OpenSSL 3's -checkend counts as more than none; a second later it has less. `-not_after`, to
  // issue a shorter one, needs OpenSSL 3.4, newer than CI's.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  for (const [cert, why] of [
    [issue("other-name.pem", { names: ["turn2.wt.avarok.net"] }), /not exactly DNS:turn1/],
    [issue("extra-name.pem", { names: [HOST, "evil.example"] }), /not exactly DNS:turn1/],
    [issue("other-key.pem", { keyName: "other.key" }), /not for this server's key/],
    [issue("placeholder.pem", { selfSigned: true }), /no public authority/],
    [expiring, /a day or less left/],
  ]) {
    const { ok, said } = check(cert);
    assert.equal(ok, false, cert);
    assert.match(said, why, cert);
  }
});

test("a certificate replaces the one in place only when it lasts longer, or that one is the placeholder", () => {
  const [shorter, longer] = [issue("shorter.pem", { days: 30 }), issue("longer.pem", { days: 80 })];
  assert.equal(check(longer, shorter).ok, true);
  const { ok, said } = check(shorter, longer);
  assert.equal(ok, false);
  assert.match(said, /not later/);
  assert.equal(check(shorter, issue("held-placeholder.pem", { selfSigned: true })).ok, true);
});
