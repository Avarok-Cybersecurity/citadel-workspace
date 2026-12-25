/** TEMPORARY, with check-vpn-full-tunnel-is-proved.mjs. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { towardsMaster } from "../check-vpn-full-tunnel-is-proved.mjs";

const pr = (base, draft) => ({ pull_request: { base: { ref: base }, draft } });
const queue = (base) => ({ merge_group: { base_ref: base } });

test("a pull request that is not a draft, the queue and master itself are on the way to master; nothing else is", () => {
  const on = [["pull_request", "refs/pull/1/merge", pr("master", false)], ["merge_group", "refs/heads/gh-readonly-queue/x", queue("refs/heads/master")], ["push", "refs/heads/master", {}], ["workflow_dispatch", "refs/heads/master", {}]];
  const off = [["pull_request", "refs/pull/1/merge", pr("master", true)], ["pull_request", "refs/pull/1/merge", pr("feat/vpn", false)], ["merge_group", "refs/heads/gh-readonly-queue/x", queue("refs/heads/other")], ["push", "refs/heads/feat/vpn", {}], [undefined, undefined, {}]];
  for (const [name, ref, event] of on) assert.ok(towardsMaster({ name, ref, event }), name);
  for (const [name, ref, event] of off) assert.equal(towardsMaster({ name, ref, event }), null, `${name} ${ref}`);
});

test("as run by CI: refused when made ready, let through as a draft", () => {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  const run = (draft) => {
    writeFileSync(join(dir, "event.json"), JSON.stringify(pr("master", draft)));
    return spawnSync(process.execPath, [fileURLToPath(new URL("../check-vpn-full-tunnel-is-proved.mjs", import.meta.url))], {
      encoding: "utf8", env: { GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: join(dir, "event.json"), GITHUB_REF: "refs/pull/1/merge" } });
  };
  const [ready, draft] = [run(false), run(true)];
  rmSync(dir, { recursive: true });
  assert.equal(ready.status, 1);
  assert.match(ready.stdout, /::error::\d+ known failures, \d+ proving nothing yet, \d+ waiting: THE VPN MUST NOT BE RELEASED/);
  assert.equal(draft.status, 0, draft.stderr);
});
