/** What the create's tests run in: a stand-in account and GitHub, with every line that would be sent. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cloudflare } from "../cloudflare.mjs";
import { createEnvironment as create } from "../create.mjs";
import { dryGithub, dryTransport, standInAccount } from "../dry.mjs";
import { TARGET } from "../names.mjs";
import { githubIssue } from "../issue.mjs";
import { githubRecord } from "../record.mjs";

/** The profiles' own check is tested by itself (profiles.test.mjs); it asks a remote. */
export const createEnvironment = (io, inputs, requireProfiles = () => {}) => create(io, inputs, requireProfiles);

export const SECRET = "5".repeat(64);
export const STAGING = {
  compatibility_date: "2026-09-01", assets: { not_found_handling: "single-page-application", run_worker_first: true },
  durable_objects: { bindings: [{ name: "WORKSPACE_V2", class_name: "WorkspaceServerV2" }, { name: "PAIRING_SHARD", class_name: "PairingShard" }] },
  vars: { DEPLOYMENT: "staging", CONTROL_HOST: "staging.avarok.net", PUBLIC_ORIGIN: "https://staging.avarok.net", TENANT_PATH_ROUTING: "off", TURN_POOL: "[]", STAGING_PROOF: "on" },
};
export const INPUTS = { salt: "a".repeat(64), verifier: "b".repeat(64) };

export function world() {
  const account = standInAccount();
  const rows = [], issues = [], sent = [];
  const transport = dryTransport(account, (l) => sent.push(l));
  const github = dryGithub(rows, issues, (l) => sent.push(l.startsWith("NOTE POST github:/deployments") ? "NOTE" : l.replace("NOTE", "SAID")));
  const io = {
    cf: cloudflare(TARGET, transport), record: githubRecord(github, "0".repeat(40)), issue: githubIssue(github),
    page: (url) => transport.page(url), say: (l) => sent.push(l), pause: async () => {}, now: () => new Date("2026-12-28T03:00:00Z"),
    random: (n) => (n === 32 ? SECRET : "0123456789ab"), readStaging: async () => STAGING,
    withFiles: async (config, secrets, use) => {
      const dir = mkdtempSync(join(tmpdir(), "create-test-"));
      try {
        writeFileSync(join(dir, "c.json"), JSON.stringify(config));
        writeFileSync(join(dir, "s.json"), JSON.stringify(secrets));
        return await use(join(dir, "c.json"), join(dir, "s.json"));
      } finally { rmSync(dir, { recursive: true }); }
    },
  };
  const made = () => sent.filter((l) => /^(API {2}(POST \/(acc|zon)|PUT|DELETE)|RUN)/.test(l));
  return { account, rows, issues, sent, transport, io, made };
}
export const states = (rows) => rows.map(({ payload: p }) => `${p.kind} ${p.state}${p.id === null ? "" : " id"}`);
