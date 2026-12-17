/**
 * An artifact's identity (the invariants build-once and digest-addressed): its commit, and the
 * digest of a manifest naming every file it holds with that file's SHA-256. Recomputing the digest
 * over an unpacked artifact proves it holds exactly what was built -- no file changed, none added,
 * none missing -- whatever archive format carried it between jobs.
 *
 * Pure: the adapter hashes the files and hands over [{path, sha256}]; nothing here reads a disk.
 */
import { createHash } from "node:crypto";

/** The file in an artifact's root that records its commit and digest; not part of the manifest. */
export const ARTIFACT_RECORD = "artifact.json";

const SHA256 = /^[0-9a-f]{64}$/;

function checkPath(path) {
  if (typeof path !== "string" || path === "" || path.startsWith("/") || path.includes("\\") || path.split("/").some((p) => p === "" || p === "." || p === "..")) {
    throw new Error(`artifact: ${JSON.stringify(path)} is not a relative path inside the artifact`);
  }
}

/** The manifest's text: one "<sha256>  <path>" line per file, sorted by path. */
export function manifestOf(entries) {
  const seen = new Set();
  for (const { path, sha256 } of entries) {
    checkPath(path);
    if (path === ARTIFACT_RECORD) throw new Error(`artifact: ${ARTIFACT_RECORD} records the digest; it is not one of the files`);
    if (!SHA256.test(sha256 ?? "")) throw new Error(`artifact: ${path} has no SHA-256`);
    if (seen.has(path)) throw new Error(`artifact: ${path} is listed twice`);
    seen.add(path);
  }
  if (seen.size === 0) throw new Error("artifact: holds no files");
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sorted.map((e) => `${e.sha256}  ${e.path}\n`).join("");
}

/** `sha256:<hex>` of the manifest. */
export const digestOf = (entries) => `sha256:${createHash("sha256").update(manifestOf(entries)).digest("hex")}`;

/** The record written beside the files: what was built from which commit. */
export function recordOf({ sha, entries }) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) throw new Error(`artifact: ${JSON.stringify(sha)} is not a commit id`);
  return { sha, digest: digestOf(entries), files: entries.length };
}

/**
 * Throws unless the unpacked files (`entries`) are the artifact `record` names and `expected`
 * (the pointer's digest, when there is one) agrees with it.
 */
export function assertArtifact({ record, entries, sha, expected }) {
  const actual = digestOf(entries);
  if (record.sha !== sha) throw new Error(`artifact: built from ${record.sha}, not ${sha}`);
  if (record.digest !== actual) throw new Error(`artifact: its files digest to ${actual}, not the ${record.digest} it was built as`);
  if (expected !== null && expected !== actual) throw new Error(`artifact: digests to ${actual}, not the ${expected} the pointer names`);
  return actual;
}
