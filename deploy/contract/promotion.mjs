/**
 * Whether a change to an environment's pointer may merge (the invariants verified-before-promotion,
 * digest-addressed and rollback-is-a-revert). Pure: the adapter gathers the facts -- which commits
 * are on main, what the verifying environment's deployment log says, which artifact exists -- and
 * this decides. A rollback is the same question: reverting a pointer names an earlier commit that
 * the verifier ran, so it passes for the same reasons the original promotion did.
 */
import { formatPointer, parsePointer } from "./pointer.mjs";

/**
 * What a change does to the pointer at `pointerPath`:
 *   {kind: "none"}                    the pointer is untouched; nothing to decide
 *   {kind: "promotion", pointer}      the pointer moves; promotionProblems decides
 *   {kind: "refused", problems}       a pointer change no promotion may make
 */
export function promotionRequest({ environment, pointerPath, changedPaths, headText, schema }) {
  if (!changedPaths.includes(pointerPath)) return { kind: "none" };
  if (headText === null) return { kind: "refused", problems: [`${pointerPath} cannot be deleted: promote a commit, or revert to an earlier pointer`] };
  const others = changedPaths.filter((p) => p !== pointerPath);
  if (others.length) return { kind: "refused", problems: [`a promotion changes ${pointerPath} and nothing else; this also changes ${others.join(", ")}`] };
  let pointer;
  try {
    pointer = parsePointer(headText, environment, schema);
  } catch (e) {
    return { kind: "refused", problems: [e.message] };
  }
  if (headText !== formatPointer(pointer)) return { kind: "refused", problems: [`${pointerPath} is not in its written form; write it with scripts/promote.mjs`] };
  return { kind: "promotion", pointer };
}

/**
 * Every reason `pointer` may not be promoted, given:
 *   onMain          the commit is reachable from main
 *   agentVersion    the agent version that commit builds
 *   deployments     the verifier's deployment log: [{environment, sha, payload, states}]
 *   artifactDigest  the digest of the stored artifact for the commit, recomputed; null if none
 */
export function promotionProblems(pointer, verifier, facts, schema) {
  const problems = [];
  if (facts.onMain !== true) problems.push(`${pointer.sha} is not on main`);
  if (facts.agentVersion !== pointer.agent_version) problems.push(`${pointer.sha} builds agent ${facts.agentVersion}, not ${pointer.agent_version}`);
  const ran = facts.deployments.filter((d) => d.environment === verifier && d.sha === pointer.sha && d.states.includes("success"));
  const records = ran.flatMap((d) => {
    try {
      return [parsePointer(JSON.stringify(d.payload), verifier, schema)];
    } catch {
      return [];
    }
  });
  if (ran.length === 0) problems.push(`${verifier} never deployed and verified ${pointer.sha}`);
  else if (!records.some((r) => r.digest === pointer.digest && r.agent_version === pointer.agent_version)) {
    problems.push(`${verifier} verified ${pointer.sha} as ${records.map((r) => r.digest).join(", ") || "an unreadable record"}, not ${pointer.digest}`);
  }
  if (facts.artifactDigest === null) problems.push(`no stored artifact for ${pointer.sha} (expired, or never built)`);
  else if (facts.artifactDigest !== pointer.digest) problems.push(`the stored artifact for ${pointer.sha} is ${facts.artifactDigest}, not ${pointer.digest}`);
  return problems;
}
