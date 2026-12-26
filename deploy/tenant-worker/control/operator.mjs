/**
 * The operator dashboard's read API (docs/plans/operator-dashboard/PLAN.md), for the owner's local
 * agent, which holds the operator key and signs each request:
 *
 *   POST /api/operator/snapshot   -> 200 the snapshot the cron monitor last wrote (operator-snapshot.mjs)
 *   POST /api/operator/fetch      -> 200 { live } from every tenant's object now (operator-live.mjs),
 *                                    or 429 { retry_after_ms } inside a minute of the last one
 *
 * Each body is a signed operator request (citadel-support-signature): `{ payload, signature }`, an
 * ML-DSA-65 signature by the key in CITADEL_OPERATOR_MLDSA_PUBLIC_KEY, whose action must be the
 * route's. Support's order: the signature is verified first, then its nonce is claimed in D1 (so it
 * is served once), and only then is anything read.
 *
 * Every refusal before that point (no key configured, too large, unsigned, another key or domain,
 * another audience, expired, replayed, the wrong route) is the very answer an unknown `/api/*`
 * path gets, so the server says nothing, not even that these routes exist. Why is logged here.
 *
 * Not a browser API: no Origin is required, and no CORS header is ever sent.
 */
import { json, noSuchRoute, readText } from "./http.mjs";
import { shapeSnapshot } from "./operator-snapshot.mjs";
import { fetchLive } from "./operator-live.mjs";

/** `{ payload, signature }`: a payload of at most 4096 bytes and a 6618-character signature. */
const OPERATOR_BODY_LIMIT = 12288;
const ROUTES = { snapshot: "read_snapshot", fetch: "fetch_live" };

/** The route `parts` (after "api") name, or null when they are not an operator route. */
export const operatorRoute = (method, parts) =>
  method === "POST" && parts.length === 2 && parts[0] === "operator" && Object.hasOwn(ROUTES, parts[1]) ? parts[1] : null;

function refused(why) {
  console.warn(`[operator] refused: ${why}`);
  return noSuchRoute();
}

export async function serveOperator(io, cfg, request, route) {
  if (cfg.operatorPublicKey === null) return refused("CITADEL_OPERATOR_MLDSA_PUBLIC_KEY is not set");
  const read = await readText(request, OPERATOR_BODY_LIMIT);
  if (read.error) return refused(`the body is over ${OPERATOR_BODY_LIMIT} bytes`);
  const nowMs = io.nowMs();
  const verified = io.verifyOperator(cfg.operatorPublicKey, read.text, cfg.controlHost, nowMs);
  if (verified?.ok !== true) return refused(String(verified?.reason ?? "the request does not verify"));
  if (verified.action !== ROUTES[route]) return refused(`a ${verified.action} request at /api/operator/${route}`);
  if (!(await io.support.claimNonce(verified.nonce, verified.expires_at_ms, nowMs))) return refused("the nonce was served already");
  if (route === "snapshot") return json(shapeSnapshot(await io.operator.snapshotRows(nowMs), nowMs));
  const gate = await io.operator.claimFetch(nowMs);
  if (!gate.admitted) return json({ error: "rate-limited", retry_after_ms: gate.retry_after_ms }, 429);
  return json({ live: await fetchLive(io, nowMs) });
}
