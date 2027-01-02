#!/usr/bin/env node
/**
 * Refuses a deployment whose published pages could be served from, or trusted by, the workspaces'
 * origin (publish-separation-rule.mjs has the rules). Reads both configurations as wrangler does,
 * and the site's related-origins file if it has one.
 *
 *   check-publish-separation.mjs <production|staging>   (deploy.sh runs it)
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig } from "wrangler";
import { targetOf } from "./deploy-targets.mjs";
import { separationProblems } from "./publish-separation-rule.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RELATED_ORIGINS = join(HERE, "../../citadel-workspaces/public/.well-known/webauthn");

const target = targetOf(process.argv[2]);
const read = (file) => unstable_readConfig({ config: join(HERE, file), env: target.wranglerEnv ?? "" });
const related = existsSync(RELATED_ORIGINS) ? JSON.parse(readFileSync(RELATED_ORIGINS, "utf8")).origins : [];
const w = read("wrangler.toml");
const problems = separationProblems(w, read("publish-worker/wrangler.toml"), related);
if (problems.length) {
  console.error(`check-publish-separation (${target.name}):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
const domain = w.vars.PUBLISHED_DOMAIN;
console.log(`check-publish-separation (${target.name}): published pages are ${domain === "" ? "off" : `on ${domain}`}, apart from the workspaces`);
