/**
 * Whether the TURN check probes our relays (pool-in-use.mjs): production's TURN_POOL decides,
 * never staging's. Found 2026-12-23: the check grepped the whole wrangler.toml for
 * `TURN_POOL = "[]"`, staging's line matched, and every relay and `closed` probe since production
 * listed turn1 and turn2 was skipped while the run reported success.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { poolInUse } from "../pool-in-use.mjs";

const CLI = fileURLToPath(new URL("../pool-in-use.mjs", import.meta.url));
const WRANGLER = fileURLToPath(new URL("../../tenant-worker/wrangler.toml", import.meta.url));

const toml = (production, staging) => [
  "name = \"citadel-tenant\"",
  "[vars]",
  `TURN_POOL = ${production}`,
  "[triggers]",
  "crons = [\"* * * * *\"]",
  "[env.staging.vars]",
  `TURN_POOL = ${staging}`,
  "",
].join("\n");

test("production listing relays is in use, though staging lists none", () => {
  assert.equal(poolInUse(toml(`'[{"id": "turn1", "host": "turn1.avarok.net"}]'`, '"[]"')), true);
});

test("production listing none is not in use, though staging lists some", () => {
  assert.equal(poolInUse(toml('"[]"', `'[{"id": "turn1", "host": "turn1.avarok.net"}]'`)), false);
  assert.equal(poolInUse(toml("'[ ]'", '"[]"')), false);
});

test("no TURN_POOL in production's [vars] is an error, not a pool out of use", () => {
  assert.throws(() => poolInUse("[vars]\nDEPLOYMENT = \"production\"\n[env.staging.vars]\nTURN_POOL = \"[]\"\n"), /has no TURN_POOL/);
});

test("the shipped wrangler.toml, as the workflow reads it", () => {
  const listed = !/^TURN_POOL = "\[\]"$/m.test(readFileSync(WRANGLER, "utf8").split(/^\[env\.staging\]/m)[0]);
  assert.equal(execFileSync("node", [CLI, WRANGLER], { encoding: "utf8" }).trim(), `used=${listed ? "yes" : "no"}`);
});
