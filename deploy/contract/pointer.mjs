/**
 * A pointer: what one environment runs. Production's is the committed file
 * deploy/environments/production.json, moved only by a promotion PR; staging's is the record of
 * its last verified deployment (the adapter's deployment log), in the same shape.
 *
 *   {"environment": "production", "sha": "<40 hex>", "digest": "sha256:<64 hex>", "agent_version": "X.Y.Z"}
 *
 * Pure: text in, a frozen pointer or a refusal out. No field has a default.
 */
import { schemaProblems } from "./schema.mjs";

/** The pointer in `text`, for `environment`; throws naming every problem. */
export function parsePointer(text, environment, schema) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(`pointer: not JSON (${e.message})`);
  }
  const problems = schemaProblems(value, schema);
  if (!problems.length && value.environment !== environment) problems.push(`$: is ${value.environment}'s pointer, not ${environment}'s`);
  if (problems.length) throw new Error(`pointer: ${problems.join("; ")}`);
  return Object.freeze({ ...value });
}

/** The committed form: keys in schema order, two-space indent, one trailing newline. */
export function formatPointer(pointer) {
  const { environment, sha, digest, agent_version } = pointer;
  return `${JSON.stringify({ environment, sha, digest, agent_version }, null, 2)}\n`;
}

/** The same commit and artifact (and the agent it expects): what a promotion must match. */
export const samePointerTarget = (a, b) => a.sha === b.sha && a.digest === b.digest && a.agent_version === b.agent_version;
