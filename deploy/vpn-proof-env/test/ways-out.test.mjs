/** The real ways out against stand-ins on this machine, the command line's defaults, the issue and master's copy. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { cloudflare } from "../cloudflare.mjs";
import { drifted, requireMastersTool } from "../drift.mjs";
import { githubIssue, ISSUE_TITLE, stepsByHand } from "../issue.mjs";
import { ACCOUNT_ID, D1, hostOf, labelOf, MIGRATION_GONE, OTHERS, routeOf, TARGET, WORKER, ZONE_NAME } from "../names.mjs";
import { realGithub, realTransport } from "../../adapters/cloudflare/vpn-proof.mjs";

const cleanup = [];
after(() => cleanup.forEach((f) => f()));

/** A server that answers with `answer(request, body)` as `[status, json]` and keeps what it was sent. */
async function standIn(answer) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; }).on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const [status, json] = answer(req, body, seen.length);
      res.writeHead(status, { "content-type": "application/json" }).end(typeof json === "string" ? json : JSON.stringify(json));
    });
  });
  await new Promise((up) => server.listen(0, "127.0.0.1", up));
  cleanup.push(() => server.close());
  return { api: `http://127.0.0.1:${server.address().port}`, seen };
}
const TOKEN = "stand-in-token";
const page = (url) => Number(/[?&]page=(\d+)/.exec(url)?.[1]);

test("a real listing asks for every page, sends the token, and takes only the zone of our name", async () => {
  const row = (i) => ({ name: `db-${i}`, uuid: `id-${i}` });
  const { api, seen } = await standIn((req) => {
    const result = req.url.startsWith("/zones?") ? [{ id: "f".repeat(32), name: "other.net" }, { id: "0".repeat(32), name: ZONE_NAME }]
      : req.url.endsWith("/routes") ? [] : page(req.url) === 1 ? Array.from({ length: 100 }, (_, i) => row(i)) : [row(100)];
    return [200, { success: true, result }];
  });
  const cf = cloudflare(TARGET, realTransport(TOKEN, { api }));
  assert.equal((await cf.lists.d1()).length, 101);
  await cf.lists.route();
  assert.equal(seen.at(-1).url, `/zones/${"0".repeat(32)}/workers/routes`);
  assert.ok(seen.every((r) => r.headers.authorization === `Bearer ${TOKEN}`));
});

test("a refusal is an error however it is said: by status, by success false, or by no JSON", async () => {
  for (const [status, body] of [[403, { success: false, errors: [{ message: "no" }] }], [200, { success: false, errors: [] }], [502, "<html>"]]) {
    const { api } = await standIn(() => [status, body]);
    await assert.rejects(cloudflare(TARGET, realTransport(TOKEN, { api })).lists.worker(), new RegExp(`HTTP ${status}`));
  }
});

test("the empty Worker's upload carries the migration that deletes the classes, and binds nothing", async () => {
  const { api, seen } = await standIn(() => [200, { success: true, result: {} }]);
  await cloudflare(TARGET, realTransport(TOKEN, { api })).emptyWorker({ kind: "worker", name: WORKER, id: "x" }, "vpn-proof-v1");
  const [{ method, url, body, headers }] = seen;
  assert.deepEqual([method, url], ["PUT", `/accounts/${ACCOUNT_ID}/workers/scripts/${WORKER}`]);
  assert.match(headers["content-type"], /^multipart\/form-data/);
  const metadata = JSON.parse(/name="metadata"[^]*?\r\n\r\n([^]*?)\r\n/.exec(body)[1]);
  assert.deepEqual([metadata.migrations, metadata.bindings, metadata.main_module], [{ old_tag: "vpn-proof-v1", new_tag: MIGRATION_GONE, deleted_classes: ["WorkspaceServerV2", "PairingShard"] }, [], "empty.mjs"]);
  assert.match(body, /filename="empty\.mjs"\r\ncontent-type: application\/javascript\+module/i);
});

test("wrangler gets the token under its own name only, and its failure is ours", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-npx-"));
  cleanup.push(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "npx"), `#!/bin/sh\n[ "$CLOUDFLARE_API_TOKEN" = ${TOKEN} ] && [ -z "$CLOUDFLARE_ENV$CITADEL_CF_TOKEN" ] && [ "$*" = "--no-install wrangler deploy" ]\n`, { mode: 0o755 });
  const saved = { ...process.env };
  Object.assign(process.env, { PATH: `${dir}:${process.env.PATH}`, CLOUDFLARE_ENV: "production", CITADEL_CF_TOKEN: "x" });
  try {
    const { run } = realTransport(TOKEN, { cwd: dir });
    await run(["deploy"]);
    await assert.rejects(run(["delete"]), /wrangler delete exited 1/);
  } finally { process.env = saved; }
  assert.throws(() => realTransport(undefined), /CITADEL_CF_TOKEN is not set/);
});

test("GitHub's own failure is tried again; its refusal is not", async () => {
  const flaky = await standIn((q, b, n) => (n < 3 ? [502, "x"] : [200, []]));
  assert.deepEqual(await realGithub("t", "o/r", flaky.api, { waitMs: 1 })("GET", "/deployments"), []);
  assert.equal(flaky.seen.length, 3);
  const refused = await standIn(() => [403, { message: "no" }]);
  await assert.rejects(realGithub("t", "o/r", refused.api, { waitMs: 1 })("POST", "/deployments", {}), /HTTP 403/);
  assert.equal(refused.seen.length, 1);
});

test("the issue is found over every page, by title and the workflow's own token", async () => {
  const mine = { number: 7, title: ISSUE_TITLE, user: { login: "github-actions[bot]" } };
  const { api, seen } = await standIn((req) => [200, page(req.url) === 1 ? Array.from({ length: 100 }, () => ({ ...mine, title: "x" })) : [mine, { ...mine, number: 8, user: { login: "someone" } }, { ...mine, number: 9, pull_request: {} }]]);
  assert.deepEqual(await githubIssue(realGithub("t", "o/r", api)).open(), [7]);
  assert.ok(seen.every((r) => r.url.includes("state=open")));
});

test("the steps by hand name each thing in order with the id recorded, and nothing of anyone else's", () => {
  const host = hostOf(labelOf("0123456789ab"));
  const bare = stepsByHand(host, []);
  const at = [routeOf(host), `the Worker \`${WORKER}\``, `D1: \`${D1}\``].map((n) => bare.indexOf(n));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
  assert.equal(bare.match(/no id recorded yet/g).length, 3);
  assert.match(stepsByHand(host, [{ kind: "d1", name: D1, id: "abc" }]), /recorded id `abc`/);
  for (const name of Object.values(OTHERS).flat()) assert.ok(!bare.includes(`\`${name}\``), name);
  assert.doesNotMatch(bare, /production|staging\.avarok\.net\/\*`.*staging\.avarok\.net\/\*`/);
});

test("without --send nothing is sent, and it is never the default", () => {
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), ...args], { encoding: "utf8", env: { PATH: process.env.PATH } });
  const dry = cli("delete", "--target", "vpn-proof");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /DRY RUN: nothing is sent[^]*PROVED GONE/);
  // With no token to send with, a run that means to send stops at once.
  assert.match(cli("delete", "--target", "vpn-proof", "--send").stderr, /CITADEL_CF_TOKEN is not set/);
  assert.match(cli("delete").stderr, /--target vpn-proof is required/);
});

test("a create needs every file master has, the same; what only this branch has is its own", () => {
  const line = (path, sha) => `100644 blob ${sha}\t${path}\n`;
  const master = line("a.mjs", "1") + line("b.mjs", "2");
  assert.deepEqual(drifted(master, master + line("create.mjs", "3")), []);
  assert.deepEqual(drifted(master, line("a.mjs", "9")), ["a.mjs", "b.mjs"]);
  assert.throws(() => drifted("", master), /master does not hold this tool/);
});

test("a real create compares with master before anything else", () => {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-git-"));
  cleanup.push(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "git"), "#!/bin/sh\necho \"asked for $3\" >&2; exit 1\n", { mode: 0o755 });
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../cli.mjs", import.meta.url)), "create", "--target", "vpn-proof", "--send"], {
    encoding: "utf8", env: { PATH: `${dir}:/bin`, CITADEL_CF_TOKEN: "x", GH_TOKEN: "x", GITHUB_REPOSITORY: "o/r", GITHUB_API_URL: "http://127.0.0.1:9" },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /git fetch: asked for fetch/);
  assert.equal(r.stdout, "");
});

test("every part of the tool is compared with the master fetched, committed or not", () => {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-drift-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  // Run by a git hook, this process is told of the hook's own repository.
  for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
  const git = (at, ...args) => {
    const r = spawnSync("git", ["-C", join(dir, at), "-c", "user.name=t", "-c", "user.email=t@example.net", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const put = (at, path, text) => { mkdirSync(dirname(join(dir, at, path)), { recursive: true }); writeFileSync(join(dir, at, path), text); };
  const PARTS = ["deploy/vpn-proof-env/cli.mjs", "deploy/adapters/cloudflare/vpn-proof.mjs", ".github/workflows/vpn-proof-env.yml"];
  mkdirSync(join(dir, "master"));
  git("master", "init", "-q", "-b", "master");
  for (const p of PARTS) put("master", p, "1");
  git("master", "add", ".");
  git("master", "commit", "-qm", "1");
  git(".", "clone", "-q", join(dir, "master"), "here");
  const here = join(dir, "here");
  assert.doesNotThrow(() => requireMastersTool(here));
  put("here", "deploy/vpn-proof-env/create.mjs", "only here");
  git("here", "add", ".");
  git("here", "commit", "-qm", "create");
  assert.doesNotThrow(() => requireMastersTool(here));
  for (const p of PARTS) {
    put("here", p, "2");
    assert.throws(() => requireMastersTool(here), new RegExp(`not the same as on master.*${p}`), `${p}, not committed`);
    put("here", p, "1");
  }
  put("master", PARTS[1], "3");
  git("master", "commit", "-qam", "master moved");
  assert.throws(() => requireMastersTool(here), new RegExp(PARTS[1]));
});
