#!/usr/bin/env node
/**
 * The VPN proof environment's commands, run by .github/workflows/vpn-proof-env.yml.
 *
 *   node cli.mjs due    --target vpn-proof            prints due=yes|no from the record alone; fails if
 *                                                     the tracking issue is open and nothing is recorded
 *   node cli.mjs delete --target vpn-proof [--send] [--if-due]
 *                                                     removes what the record says was made; --if-due:
 *                                                     only if it is old enough for the unattended delete
 *   node cli.mjs check  --target vpn-proof [--send]   read-only: the token, the plan, the usage
 *   node cli.mjs create --target vpn-proof [--send]   PROOF_SALT and PROOF_VERIFIER in the environment.
 *                                                     This one and check are on feat/vpn only
 *
 * Without --send nothing is sent: every request and command is printed instead, by the same code.
 * With it, GH_TOKEN, GITHUB_REPOSITORY and GITHUB_API_URL reach the record and CITADEL_CF_TOKEN reaches Cloudflare.
 */
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cloudflare } from "./cloudflare.mjs";
import { deleteEnvironment, overdue } from "./delete.mjs";
import { dryGithub, dryTransport, standInAccount, standInEnvironment } from "./dry.mjs";
import { requireMastersTool } from "./drift.mjs";
import { requireTarget } from "./guard.mjs";
import { githubIssue } from "./issue.mjs";
import { githubRecord } from "./record.mjs";
import { realGithub, realTransport } from "../adapters/cloudflare/vpn-proof.mjs";

const say = (line) => console.log(`== ${line}`);
const TENANT_WORKER = fileURLToPath(new URL("../tenant-worker", import.meta.url));

/** Staging's section of wrangler.toml, as wrangler reads it. */
async function readStaging() {
  const { unstable_readConfig } = createRequire(join(TENANT_WORKER, "package.json"))("wrangler");
  return unstable_readConfig({ config: join(TENANT_WORKER, "wrangler.toml"), env: "staging" });
}

/** `use(configFile, secretsFile)`, both gone afterwards. The configuration's paths are the tenant worker's. */
async function withFiles(config, secrets, use) {
  const dir = mkdtempSync(join(tmpdir(), "vpn-proof-env-"));
  const file = join(TENANT_WORKER, "wrangler.vpn-proof.json");
  try {
    writeFileSync(file, JSON.stringify(config), { flag: "wx" });
    writeFileSync(join(dir, "secrets.json"), JSON.stringify(secrets), { mode: 0o600 });
    return await use(file, join(dir, "secrets.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(file, { force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { target: { type: "string" }, send: { type: "boolean", default: false }, "if-due": { type: "boolean", default: false } },
  });
  requireTarget(values.target);
  const [command] = positionals;
  if (positionals.length !== 1 || !["due", "delete", "check", "create"].includes(command)) throw new Error("usage: cli.mjs due|delete|check|create --target vpn-proof [--send] [--if-due]");

  if (command === "due") {
    const github = realGithub(process.env.GH_TOKEN, process.env.GITHUB_REPOSITORY, process.env.GITHUB_API_URL);
    console.log(`due=${await overdue({ record: githubRecord(github), issue: githubIssue(github), now: () => new Date() }) ? "yes" : "no"}`);
    return;
  }

  // A dry delete needs something to delete: what a create leaves, there and recorded.
  const rows = [], issues = [];
  const account = standInAccount();
  if (command === "delete") standInEnvironment(account, rows, issues);
  const transport = values.send ? realTransport(process.env.CITADEL_CF_TOKEN) : dryTransport(account, console.log);
  const github = values.send ? realGithub(process.env.GH_TOKEN, process.env.GITHUB_REPOSITORY, process.env.GITHUB_API_URL) : dryGithub(rows, issues, console.log);
  const io = {
    cf: cloudflare(values.target, transport),
    record: githubRecord(github, process.env.GITHUB_SHA ?? "0".repeat(40)),
    issue: githubIssue(github),
    page: transport.page, say, readStaging, withFiles,
    pause: (seconds) => (values.send ? new Promise((done) => setTimeout(done, seconds * 1000)) : undefined),
    now: () => new Date(),
    random: (n) => randomBytes(n).toString("hex"),
  };
  if (!values.send) say("DRY RUN: nothing is sent; answers come from a stand-in account");
  if (command === "check") {
    const { preflight } = await import("./check.mjs");
    const { refusals, unknown, lines } = await preflight(io.cf, io.now());
    for (const line of lines) say(line);
    say(`${refusals.length} refusal(s), ${unknown.length} thing(s) not known`);
    if (refusals.length) throw new Error(refusals.join("; "));
    return;
  }
  const create = async () => (await import("./create.mjs")).createEnvironment(io, {
    salt: values.send ? process.env.PROOF_SALT : "0".repeat(64), verifier: values.send ? process.env.PROOF_VERIFIER : "0".repeat(64),
  });
  if (command === "create") {
    if (values.send) requireMastersTool();
    await create();
    return;
  }
  await deleteEnvironment(io, { ifDue: values["if-due"] });
}

main().catch((e) => { console.error(`vpn-proof-env: ${e?.message ?? e}`); process.exit(1); });
