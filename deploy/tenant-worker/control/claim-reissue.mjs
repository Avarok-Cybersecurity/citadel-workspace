/**
 * A new claim code, for the browser that created the workspace.
 *
 *   POST /api/tenants/<slug>/claim-code {reissue_secret}
 *     200 {claim_code, workspace_host, reissue_until}
 *     403 not-creator         no such workspace, no such secret, or none was ever given: one answer
 *     409 already-claimed     someone owns it; its code is unchanged
 *     409 reissue-superseded  another request for the same workspace overtook this one
 *     410 reissue-expired     more than a day after a code was first handed over
 *     429 rate-limited
 *     502 reissue-interrupted it stopped part-way: no code was given out, and asking again finishes it
 *
 * The secret comes with the creation's 201 and only its hash is kept. While the workspace is
 * unclaimed it is worth as much as the code itself, so the browser seals it (the UI's
 * claim-reissue.ts) and it is accepted in a body only, never a URL.
 *
 * The code is held in three places: the registry's hash (which opens the billing portal), the
 * kernel (which makes its bearer the Owner) and the tenant object's record (which configures the
 * kernel at a restart). In that order: the registry stops honouring the old code, the object
 * replaces it, then the registry learns the new one. Stopped at any point, the portal is shut,
 * at most one code claims, and the same secret starts again.
 */
import { json, refuse } from "./http.mjs";
import { digestsEqual, randomHex, sha256Hex } from "./secrets.mjs";
import { checkSlug } from "./slug.mjs";
import { slugHost } from "./tenant-domains.mjs";

export const REISSUE_WINDOW_SECONDS = 86400;
/** Requests from one address in an hour, right or wrong: the guessing surface (a 256-bit secret). */
export const MAX_REQUESTS_PER_ADDRESS = 20;
/** Codes one workspace may be given in an hour. Counted once the secret matched, so nobody else can use them up. */
export const MAX_REISSUES_PER_WORKSPACE = 5;
const SECRET = /^[0-9a-f]{64}$/;
/** Labels, so a hash here matches no other table's. */
const ADDRESS_LABEL = "citadel-claim-reissue-address-v1\0";
const WORKSPACE_LABEL = "citadel-claim-reissue-workspace-v1\0";

const notCreator = () => refuse("not-creator", "a new claim code is given only to the browser that created the workspace", 403);
const rateLimited = () => refuse("rate-limited", "too many requests for a new claim code; try again in an hour", 429);
const alreadyClaimed = () => refuse("already-claimed", "this workspace already has an owner", 409);

/** When the window closes for a code first handed over at `issuedAt`, or null while none has been. */
export const reissueUntil = (issuedAt) => (issuedAt === null ? null : issuedAt + REISSUE_WINDOW_SECONDS);

export async function reissueClaim(io, cfg, slug, body, ip) {
  const store = io.claimReissue;
  const now = io.now();
  const hour = Math.floor(now / 3600);
  // Counted first, well-formed or not: nothing is looked up past the limit.
  if ((await store.countAttempt(await sha256Hex(`${ADDRESS_LABEL}${ip ?? ""}`), hour)) > MAX_REQUESTS_PER_ADDRESS) return rateLimited();
  const presented = typeof body.reissue_secret === "string" && SECRET.test(body.reissue_secret) ? body.reissue_secret : null;
  const row = checkSlug(slug).ok ? await io.store.holder(slug, now) : null;
  if (presented === null || row?.status !== "active" || !digestsEqual(await sha256Hex(presented), row.reissue_hash)) return notCreator();
  const until = reissueUntil(row.claim_issued_at);
  if (until !== null && now >= until) return refuse("reissue-expired", "a new claim code could be issued for 24 hours after the first one", 410);
  if ((await store.countAttempt(await sha256Hex(`${WORKSPACE_LABEL}${row.tenant_id}`), hour)) > MAX_REISSUES_PER_WORKSPACE) return rateLimited();

  try {
    return await reissue(io, cfg, row, now);
  } catch (e) {
    console.error(`[control] re-issuing the claim code of ${slug} stopped: ${e?.message ?? e}`);
    return refuse("reissue-interrupted", "the new claim code could not be issued; please try again", 502);
  }
}

async function reissue(io, cfg, { slug, tenant_id }, now) {
  const store = io.claimReissue;
  const object = io.tenant(slug);
  const before = await object.claimState();
  if (before.state === "claimed") {
    await store.restore(slug, tenant_id, before.password_sha256);
    return alreadyClaimed();
  }
  const begun = await store.begin(slug, tenant_id, now);
  if (begun === null) return notCreator();
  const code = randomHex(32);
  const after = await object.replaceClaimCode({ attempt: begun.attempt, code });
  const finished = after.state !== "superseded" && (await store.finish(slug, tenant_id, begun.attempt, after.password_sha256));
  // Claimed between the two looks: its owner's code is back in the registry.
  if (after.state === "claimed") return alreadyClaimed();
  if (!finished) return refuse("reissue-superseded", "another new claim code was asked for at the same time; please try again", 409);
  return json({ claim_code: code, workspace_host: slugHost(cfg, slug), reissue_until: reissueUntil(begun.issuedAt) });
}
