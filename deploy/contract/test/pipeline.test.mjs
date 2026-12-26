/**
 * The pipeline over the port. The adapter here is an in-memory one, and it is the ONLY double:
 * the port is the pipeline's whole I/O boundary (SBIO), so recording what is asked of it tests
 * the real pipeline, artifact, smoke and rules code end to end. It is also the smallest adapter
 * that implements the port -- what a second provider's adapter starts from.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTRACT } from "../contract.mjs";
import { buildArtifact, deployPointer } from "../pipeline.mjs";
import { assertPort, PORT_OPERATIONS } from "../port.mjs";
import { environmentOf } from "../rules.mjs";

const SHA = "a".repeat(40);
const FILES = [{ path: "bundle/worker.js", sha256: "1".repeat(64) }, { path: "ui-dist/version.json", sha256: "2".repeat(64) }];
const VERSION = { entry: "/assets/x.js", seq: 1 };

function memoryAdapter({ smokeFails = false, preflightFails = false } = {}) {
  const calls = [];
  const store = new Map();
  const note = (op, detail) => calls.push(detail === undefined ? op : `${op}:${detail}`);
  return {
    calls,
    store,
    describe: () => ({ name: "memory", botCheckScriptOrigin: "https://bot.example" }),
    build: ({ sha }) => (note("build", sha), { dir: `/built/${sha}` }),
    hashFiles: ({ dir }) => (note("hashFiles", dir), FILES),
    uploadArtifact: ({ sha, dir, record }) => (note("upload", sha), store.set(sha, { dir, record })),
    fetchArtifact: ({ sha }) => (note("fetch", sha), store.get(sha) ?? null),
    artifactVersion: () => VERSION,
    preflight: ({ env }) => {
      note("preflight", env.name);
      if (preflightFails) throw new Error("secrets not set: TURNSTILE_SECRET");
    },
    migrate: ({ env }) => note("migrate", env.controlDb),
    deploy: ({ env }) => note("deploy", env.compute),
    smoke: ({ obligations }) => (note("smoke", obligations.length), smokeFails ? [{ id: "robots", url: "u", problems: ["answered 200, not 426"] }] : []),
    recordDeployment: ({ env, pointer, state }) => note("record", `${env.name}:${state}:${pointer.sha.slice(0, 4)}`),
  };
}

const staging = environmentOf(CONTRACT, "staging");

test("an adapter missing any port operation is refused, by name", () => {
  for (const op of PORT_OPERATIONS) {
    const a = memoryAdapter();
    delete a[op];
    assert.throws(() => assertPort(a), new RegExp(`does not implement ${op}`));
  }
});

test("build runs once and stores the tree under its commit and digest", async () => {
  const a = memoryAdapter();
  const record = await buildArtifact(a, { sha: SHA });
  assert.match(record.digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(a.calls, [`build:${SHA}`, `hashFiles:/built/${SHA}`, `upload:${SHA}`]);
});

test("a deploy verifies, records, preflights, migrates before deploying, smokes, then records success", async () => {
  const a = memoryAdapter();
  const { digest } = await buildArtifact(a, { sha: SHA });
  a.calls.length = 0;
  await deployPointer(a, { env: staging, pointer: { environment: "staging", sha: SHA, digest, agent_version: "0.10.7" } });
  assert.deepEqual(a.calls, [
    `fetch:${SHA}`, `hashFiles:/built/${SHA}`, "record:staging:in_progress:aaaa", "preflight:staging",
    "migrate:citadel-control-staging", "deploy:citadel-tenant-staging", "smoke:5", "record:staging:success:aaaa",
  ]);
  assert.ok(!a.calls.some((c) => c.startsWith("build")), "a deploy never builds");
});

test("an artifact that is missing or does not match the pointer is refused before anything is touched", async () => {
  const a = memoryAdapter();
  const pointer = { environment: "staging", sha: SHA, digest: `sha256:${"0".repeat(64)}`, agent_version: "0.10.7" };
  await assert.rejects(deployPointer(a, { env: staging, pointer }), /no stored artifact.*deploys never build/);
  await buildArtifact(a, { sha: SHA });
  a.calls.length = 0;
  await assert.rejects(deployPointer(a, { env: staging, pointer }), /not the sha256:0+ the pointer names/);
  assert.deepEqual(a.calls.filter((c) => /record|migrate|deploy/.test(c)), []);
});

test("a pointer for another environment is refused", async () => {
  await assert.rejects(deployPointer(memoryAdapter(), { env: staging, pointer: { environment: "production", sha: SHA, digest: "x", agent_version: "1.0.0" } }), /a production pointer cannot deploy staging/);
});

test("a failed smoke or preflight is recorded as failure, and the deploy fails", async () => {
  for (const [opts, message, last] of [[{ smokeFails: true }, /smoke: robots/, "smoke:5"], [{ preflightFails: true }, /secrets not set/, "preflight:staging"]]) {
    const a = memoryAdapter(opts);
    const { digest } = await buildArtifact(a, { sha: SHA });
    a.calls.length = 0;
    await assert.rejects(deployPointer(a, { env: staging, pointer: { environment: "staging", sha: SHA, digest, agent_version: "0.10.7" } }), message);
    assert.deepEqual(a.calls.slice(-2), [last, "record:staging:failure:aaaa"]);
  }
});
