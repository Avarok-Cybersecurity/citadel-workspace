#!/usr/bin/env node
/**
 * Whether production gives members any of our relays: TURN_POOL in the [vars] table of
 * deploy/tenant-worker/wrangler.toml (production's; staging's is [env.staging.vars]).
 *
 *   node pool-in-use.mjs <wrangler.toml>     prints "used=yes" or "used=no"
 *
 * The TURN check used to ask `grep -qx 'TURN_POOL = "[]"'` of the whole file, which staging's own
 * `TURN_POOL = "[]"` always answered: from the day production listed turn1 and turn2 the relay
 * and `closed` probes were skipped, green, every run. A file whose [vars] has no TURN_POOL is an
 * error, never "not in use".
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EMPTY = /^TURN_POOL\s*=\s*(["'])\[\s*\]\1\s*$/;

const HEADER = /^\s*\[\[?\s*([^\]\s]+)\s*\]\]?\s*(#.*)?$/;

/** True when production's TURN_POOL in `toml` lists a relay, false when it lists none. */
export function poolInUse(toml) {
  let table = "";
  for (const line of toml.split("\n")) {
    const header = HEADER.exec(line);
    if (header !== null) table = header[1];
    else if (table === "vars" && /^TURN_POOL\s*=/.test(line)) return !EMPTY.test(line.trim());
  }
  throw new Error("wrangler.toml's [vars] has no TURN_POOL (production's; it may be \"[]\")");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.argv[2];
  if (path === undefined) {
    console.error("usage: pool-in-use.mjs <wrangler.toml>");
    process.exit(2);
  }
  console.log(`used=${poolInUse(readFileSync(path, "utf8")) ? "yes" : "no"}`);
}
