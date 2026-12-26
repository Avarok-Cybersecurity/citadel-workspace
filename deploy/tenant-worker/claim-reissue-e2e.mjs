/**
 * Claim-code re-issue proof: the codes tried by real Citadel clients against a tenant's Durable
 * Object under `wrangler dev`, as a person who lost the first code would (control/claim-reissue.mjs).
 *
 *   node claim-reissue-e2e.mjs <persist-dir>      (from this directory, like admission.mjs; a fresh directory)
 *
 * The workspace's creator is given a new code; a client presenting the old one is refused and one
 * presenting the new one becomes the owner; then another code is refused. The object is restarted
 * in between, so the new code is also shown to outlive the node that accepted it.
 */
import { CUSTOMER_TERMS_VERSION } from "./control/customer-terms.mjs";
import { check, client, DEV_OVERRIDES, HTTP_BASE, requestOnceEnrolled, secret, short, startWrangler, stopWrangler, verdict } from "./proof-lib.mjs";

const persistTo = process.argv[2];
if (!persistTo) {
  console.error("usage: node claim-reissue-e2e.mjs <persist-dir>");
  process.exit(2);
}
const slug = "lost-code";
const results = [];
const clients = [];
let wrangler = null;

const post = (path, body) => fetch(`${HTTP_BASE}${path}`, { method: "POST", headers: { origin: HTTP_BASE, "content-type": "application/json" }, body: JSON.stringify(body) });
const reissue = (reissue_secret) => post(`/api/tenants/${slug}/claim-code`, { reissue_secret });
const claim = (c, code) => requestOnceEnrolled(c, {
  UpdateWorkspace: { workspace_id: null, name: null, description: null, workspace_master_password: code, metadata: [...Buffer.from('{"initialized":true}')] },
});

try {
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  const created = await (await post("/api/tenants", {
    slug, display_name: "Lost code", tier: "free", turnstile_token: "XXXX.DUMMY.TOKEN.XXXX", accepted_customer_terms_version: CUSTOMER_TERMS_VERSION,
  })).json();
  const answer = await reissue(created.reissue_secret);
  const issued = await answer.json();
  check(results, "the creator is given a new code", answer.status === 200 && issued.claim_code !== created.claim_code, `HTTP ${answer.status}`);

  await stopWrangler(wrangler);
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  const owner = await client(slug);
  clients.push(owner);
  const [name, password] = [`owner${Date.now()}`, secret()];
  await owner.register(name, password);
  await owner.connect(name, password);
  const old = await claim(owner, created.claim_code);
  check(results, "after a restart, the old code claims nothing", /Invalid workspace master access password/.test(old.Error ?? ""), short(old));
  const now = await claim(owner, issued.claim_code);
  check(results, "after a restart, the new code makes its bearer the owner", now.Workspace !== undefined, short(now));

  const late = await reissue(created.reissue_secret);
  check(results, "claimed, no further code is issued", late.status === 409 && (await late.json()).error === "already-claimed", `HTTP ${late.status}`);
} catch (e) {
  check(results, "proof ran to completion", false, e?.stack ?? String(e));
} finally {
  for (const c of clients) await c.shutdown().catch(() => {});
  if (wrangler !== null) await stopWrangler(wrangler);
}
process.exit(verdict("CLAIM REISSUE", results));
