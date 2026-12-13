/**
 * pq-oauth end to end in a real browser, without the shared stack:
 *
 *   example app (https://notes.example) → citadel-pq-oauth wasm → consent pop-up served by the
 *   tenant worker under `wrangler dev` (real server wasm) → sign in → consent → code → token →
 *   userinfo → renew → revoke.
 *
 *   E2E_WORKER_DIR=<deploy/tenant-worker or a copy>  E2E_UI_DIR=<public/ + the consent build>
 *   E2E_LIB_DIR=<wasm-pack --target web build of citadel-pq-oauth-web>  E2E_PERSIST=<fresh dir>
 *   PROOF_PORT=8861 PROOF_LOCAL_PROTOCOL=https NODE_TLS_REJECT_UNAUTHORIZED=0 node run.mjs
 *
 * Prints one line per step and exits non-zero at the first failure.
 */
import { PORT } from "../proof-lib.mjs";
import { flowFinished, openApp, openBrowser, recordTokenRequests, signInThroughPopup } from "./browser-flow.mjs";
import { HOST, MAX_GRANTS, OVER_CAP, required, startStack } from "./stack.mjs";

const ASKED = [...MAX_GRANTS, OVER_CAP];
const steps = [];
const step = (name, ok, detail = "") => {
  steps.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) throw new Error(`step failed: ${name}`);
};
const entry = (log, name) => log.find((l) => l.name === name);

const stack = await startStack(required("E2E_PERSIST"), required("E2E_UI_DIR"));
step("workspace created, claimed by its owner, app registered", stack.clientId.startsWith("cwa_"), stack.clientId);
const { browser, context } = await openBrowser(PORT);
let failed = false;
try {
  const tokenRequests = await recordTokenRequests(context);
  const { page, errors } = await openApp(context, required("E2E_LIB_DIR"), stack.clientId, ASKED);
  const prepared = await page.evaluate(() => ({ log: window.e2e.log, issuer: window.e2e.issuer }));
  step("prepare: the workspace's signed key document fetched and pinned", entry(prepared.log, "prepare")?.ok === true && prepared.issuer === HOST, errors.join("; "));
  const shown = await signInThroughPopup(context, page, { allow: true });
  step("the pop-up is on the workspace's own host and names it", shown.origin === `https://${HOST}` && shown.host === true, shown.origin);
  step(`${OVER_CAP} is shown but cannot be switched on (over the app's cap)`, shown.offers.filter((o) => o.disabled).length === 1, JSON.stringify(shown.offers));
  const out = await flowFinished(page);
  const complete = entry(out.log, "complete");
  step("complete: code redeemed, ID token verified", complete?.ok === true, JSON.stringify(complete).slice(0, 200));
  step("the over-cap grant was never granted", !out.session.grants.includes(OVER_CAP), out.session.grants.join(" "));
  step("one code, redeemed once", tokenRequests.filter((r) => /grant_type=authorization_code/.test(r.body ?? "")).length === 1);
  step("userinfo names the member", out.profile?.preferred_username === "owner-e2e", JSON.stringify(out.profile));
  step("renew rotates the refresh token", entry(out.log, "renew")?.ok === true && out.renewed.refresh_token !== out.session.refresh_token);
  step("revoke succeeds", entry(out.log, "revoke")?.ok === true);
  const after = entry(out.log, "fetchProfile after revoke");
  step("userinfo after revoke is invalid_token", after?.ok === false && after.reason === "invalid_token", JSON.stringify(after));
  const renewAfter = entry(out.log, "renew after revoke");
  step("renew after revoke is invalid_grant", renewAfter?.ok === false && renewAfter.reason === "invalid_grant", JSON.stringify(renewAfter));
} catch (e) {
  failed = true;
  console.error(String(e).slice(0, 2000));
  for (const p of context.pages()) console.error(`--- ${p.url()}\n${(await p.evaluate(() => document.body.innerText).catch(() => "")).slice(0, 1200)}`);
} finally {
  await browser.close();
  await stack.stop();
}
console.log(`${steps.filter((s) => s.ok).length}/${steps.length} steps passed${failed ? ", then a failure" : ""}`);
process.exit(failed ? 1 : 0);
