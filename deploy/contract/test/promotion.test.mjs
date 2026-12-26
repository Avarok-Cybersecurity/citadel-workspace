/**
 * A pointer is parsed strictly, and a promotion passes only for a commit on main that the verifier
 * deployed and verified with the same digest, whose artifact is still stored with that digest. A
 * rollback (an earlier pointer) is judged the same way. Every refusal is shown refusing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { POINTER_SCHEMA } from "../contract.mjs";
import { formatPointer, parsePointer } from "../pointer.mjs";
import { promotionProblems, promotionRequest } from "../promotion.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const D1 = `sha256:${"1".repeat(64)}`;
const D2 = `sha256:${"2".repeat(64)}`;
const prod = (sha, digest, agent = "0.10.7") => ({ environment: "production", sha, digest, agent_version: agent });
const PATH = "deploy/environments/production.json";
const request = (changedPaths, headText) => promotionRequest({ environment: "production", pointerPath: PATH, changedPaths, headText, schema: POINTER_SCHEMA });
const verified = (sha, digest, states = ["in_progress", "success", "inactive"]) => ({ environment: "staging", sha, payload: { ...prod(sha, digest), environment: "staging" }, states });
const facts = (over = {}) => ({ onMain: true, agentVersion: "0.10.7", deployments: [verified(A, D1)], artifactDigest: D1, ...over });
const judge = (pointer, f) => promotionProblems(pointer, "staging", f, POINTER_SCHEMA).join("\n");

test("a pointer is exactly its four fields, for its own environment", () => {
  const text = formatPointer(prod(A, D1));
  assert.deepEqual(parsePointer(text, "production", POINTER_SCHEMA), prod(A, D1));
  assert.throws(() => parsePointer(text, "staging", POINTER_SCHEMA), /production's pointer, not staging's/);
  assert.throws(() => parsePointer("{", "production", POINTER_SCHEMA), /not JSON/);
  assert.throws(() => parsePointer(JSON.stringify({ ...prod(A, D1), note: "x" }), "production", POINTER_SCHEMA), /note is not allowed/);
  assert.throws(() => parsePointer(JSON.stringify({ ...prod(A, D1), sha: "abc" }), "production", POINTER_SCHEMA), /sha/);
  assert.throws(() => parsePointer(JSON.stringify({ ...prod(A, "1".repeat(64)) }), "production", POINTER_SCHEMA), /digest/);
  assert.throws(() => parsePointer(JSON.stringify({ ...prod(A, D1, "v0.10") }), "production", POINTER_SCHEMA), /agent_version/);
  const { sha, ...noSha } = prod(A, D1);
  assert.ok(sha);
  assert.throws(() => parsePointer(JSON.stringify(noSha), "production", POINTER_SCHEMA), /sha is required/);
});

test("a change that leaves the pointer alone is not a promotion", () => {
  assert.deepEqual(request(["README.md"], null), { kind: "none" });
});

test("a promotion changes the pointer and nothing else, in its written form, and never deletes it", () => {
  assert.equal(request([PATH], formatPointer(prod(A, D1))).kind, "promotion");
  assert.match(request([PATH, "worker.mjs"], formatPointer(prod(A, D1))).problems.join(), /nothing else; this also changes worker\.mjs/);
  assert.match(request([PATH], JSON.stringify(prod(A, D1))).problems.join(), /written form/);
  assert.match(request([PATH], null).problems.join(), /cannot be deleted/);
  assert.match(request([PATH], "{}").problems.join(), /required/);
});

test("a commit staging deployed and verified, with that digest, still stored, may be promoted", () => {
  assert.equal(judge(prod(A, D1), facts()), "");
});

test("a rollback to an earlier commit staging verified passes like its promotion did", () => {
  const older = facts({ deployments: [verified(B, D2), verified(A, D1)], artifactDigest: D2 });
  assert.equal(judge(prod(B, D2), older), "");
});

test("a commit not on main is refused", () => {
  assert.match(judge(prod(A, D1), facts({ onMain: false })), /is not on main/);
});

test("a pointer naming another agent than its commit builds is refused", () => {
  assert.match(judge(prod(A, D1, "0.10.8"), facts()), /builds agent 0\.10\.7, not 0\.10\.8/);
});

test("a commit staging never verified is refused: deployed and failed, or never deployed", () => {
  assert.match(judge(prod(A, D1), facts({ deployments: [] })), /staging never deployed and verified/);
  assert.match(judge(prod(A, D1), facts({ deployments: [verified(A, D1, ["in_progress", "failure"])] })), /never deployed and verified/);
  assert.match(judge(prod(A, D1), facts({ deployments: [{ ...verified(A, D1), environment: "production" }] })), /never deployed and verified/);
});

test("staging having verified a different artifact of the commit is refused", () => {
  assert.match(judge(prod(A, D2), facts({ artifactDigest: D2 })), /verified a{40} as sha256:1+, not sha256:2+/);
  assert.match(judge(prod(A, D1), facts({ deployments: [{ ...verified(A, D1), payload: { nonsense: true } }] })), /an unreadable record/);
});

test("an artifact that expired, or no longer digests to the pointer, is refused", () => {
  assert.match(judge(prod(A, D1), facts({ artifactDigest: null })), /no stored artifact/);
  assert.match(judge(prod(A, D1), facts({ artifactDigest: D2 })), /stored artifact for a{40} is sha256:2+/);
});
