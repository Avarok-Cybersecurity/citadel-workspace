/**
 * pq-oauth end to end in a real browser, without the shared stack. One `wrangler dev` runs the
 * tenant worker with the real server wasm and the built UI, answering as both work.avarok.net and
 * acme.work.avarok.net. Two browser contexts:
 *
 *   B, the trusted device: the real app on https://work.avarok.net, where a member joins the
 *     workspace through the app's own sign-up.
 *   A, a fresh browser: the example app (https://notes.example) runs citadel-pq-oauth, which opens
 *     the consent pop-up on the workspace's host. The member's password alone cannot sign in here
 *     (this browser holds no account), so the pop-up pairs with B (Settings -> Security -> Add a
 *     device), then consents. Then token, userinfo, renew, revoke, and the attack cases.
 *
 *   E2E_UI_DIR=<build-ui.sh output>  E2E_LIB_DIR=<wasm-pack --target web build of citadel-pq-oauth-web>
 *   E2E_PERSIST=<fresh dir>  PROOF_PORT=8861 PROOF_LOCAL_PROTOCOL=https NODE_TLS_REJECT_UNAUTHORIZED=0
 *   E2E_PAIRING=device|window  [E2E_SHOTS=<dir for a screenshot of every page, and wrangler's output, on failure>] node run.mjs [--trusted-device-only]
 *
 * --trusted-device-only stops before the pop-up: the stack, B's join and Devices list, and the
 * CORS cases. One line per step; every step runs that can (a missing prerequisite ends the run),
 * and the exit status is non-zero if any failed.
 */
// First, before anything that can open a socket: the harness talks to this machine only.
import { onViolation, violations } from "./loopback-only.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { PORT } from "../proof-lib.mjs";
import { appStep, openApp, openBrowser, signInByPairing, signInFinished, tokenEndpoint, watchStorageWrites, withoutADropBox } from "./browser-flow.mjs";
import { attackTheCodeExchange, postToken, renewUnderAnotherKey, tokenFromOrigin, userinfoWith, APP_ORIGIN, UNREGISTERED_ORIGIN } from "./attacks.mjs";
import { HOST, MAX_GRANTS, OVER_CAP, required, startStack, UI_HOST } from "./stack.mjs";
import { approvePairing, deviceLabels, joinThroughTheApp } from "./trusted-device.mjs";

const ONLY_B = process.argv.includes("--trusted-device-only");
// What the pop-up is to the account, set by the agent and client wasm in the build (no default):
//   device   the committed binaries: it joins as a device (pairing payload version 1), which B keeps.
//   window   binaries with sign-in windows: payload version 2, B's approver says it adds no device,
//            nothing is added to B's list, and the window withdraws itself without a warning.
//            The server wasm must be built from the same SDK: the withdrawal is answered server-side,
//            and a server without it leaves the window waiting until the withdraw times out.
const PAIRING = required("E2E_PAIRING");
if (!["device", "window"].includes(PAIRING)) throw new Error(`E2E_PAIRING must be device or window, not ${PAIRING}`);
const PAYLOAD_VERSION = PAIRING === "device" ? 1 : 2;
const ASKED = [...MAX_GRANTS, OVER_CAP];
const MEMBER = { username: "member-e2e", password: "Correct-Horse-Battery-9" };
// The label the pop-up gives the device it pairs: the app that opened it (consent-pairing.ts).
const POPUP_DEVICE = `Sign-in for ${new URL(APP_ORIGIN).host}`;

const steps = [];
const step = (name, ok, detail = "") => {
  steps.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const refused = (r, reason) => r.ok === false && r.reason === reason;
// JSON.stringify(undefined) is undefined: a missing value is reported, not thrown on.
const brief = (v) => (JSON.stringify(v) ?? String(v)).slice(0, 300);

const stack = await startStack(required("E2E_PERSIST"), required("E2E_UI_DIR"));
step("workspace created, claimed by its owner, two apps registered", stack.clientId.startsWith("cwa_") && stack.otherClientId.startsWith("cwa_"), stack.clientId);
const { browser, newContext } = await openBrowser(PORT);
let failed = false;
// An error thrown where nothing awaits it (a Playwright route handler, an abandoned step) must not
// kill the process before the browser and wrangler are stopped: it is recorded and fails the run.
const uncaught = [];
// exitCode too: an error thrown past the final process.exit must still fail the run.
process.on("uncaughtException", (e) => { uncaught.push(e); process.exitCode = 1; console.error(`uncaught: ${String(e).slice(0, 300)}`); });
process.on("unhandledRejection", (e) => { uncaught.push(e); process.exitCode = 1; console.error(`unhandled rejection: ${String(e).slice(0, 300)}`); });
// A violation aborts the whole run at once, whatever step is waiting.
const aborted = new Promise((_, reject) => onViolation(reject));
aborted.catch(() => null);
async function flow() {
  const contextB = await newContext();
  const trusted = await joinThroughTheApp(contextB, MEMBER);
  step(`B: ${MEMBER.username} joined ${HOST} through the app on ${UI_HOST}`, true, trusted.errors.join("; "));
  const devicesBefore = await deviceLabels(trusted.page);
  step("B: Settings -> Security lists the account's devices", Array.isArray(devicesBefore), brief(devicesBefore));

  const contextA = await newContext();
  const cors = { registered: await tokenFromOrigin(contextA, APP_ORIGIN, stack.clientId), unregistered: await tokenFromOrigin(contextA, UNREGISTERED_ORIGIN, stack.clientId) };
  step(`CORS: the registered origin ${APP_ORIGIN} reads the token endpoint's answer`, cors.registered.readable === true && cors.registered.status === 400, brief(cors.registered));
  step(`CORS: an unregistered origin ${UNREGISTERED_ORIGIN} cannot`, cors.unregistered.readable === false, brief(cors.unregistered));
  if (ONLY_B) throw Object.assign(new Error("stopped before the pop-up (--trusted-device-only)"), { planned: true });

  const writes = await watchStorageWrites(contextA);
  const endpoint = await tokenEndpoint(contextA);
  const { page, errors } = await openApp(contextA, required("E2E_LIB_DIR"), stack.clientId, ASKED);
  const prepared = await page.evaluate(() => ({ log: window.e2e.log, issuer: window.e2e.issuer }));
  step("prepare: the workspace's signed key document fetched and pinned", prepared.log[0]?.ok === true && prepared.issuer === HOST, errors.join("; "));

  const exchange = attackTheCodeExchange(endpoint, stack.otherClientId);
  const pair = (code) => approvePairing(trusted.page, code);
  const shown = await signInByPairing(contextA, page, MEMBER, pair, { allow: true });
  step("A: the password alone is refused here (no such account) and offers a device", /no account|no_such_account/i.test(shown.refusal ?? ""), (shown.refusal ?? "").replace(/\s+/g, " ").slice(0, 400));
  step(`A: the pairing code names https://${UI_HOST}`, (shown.code ?? "").endsWith(`@https://${UI_HOST}`), (shown.code ?? "").slice(0, 120));
  const payload = /^citadel-pair:1:([A-Za-z0-9_-]+)@/.exec(shown.code ?? "")?.[1];
  const version = payload === undefined ? null : Buffer.from(payload, "base64url")[0];
  step(`A: the code is "citadel-pair:1:" with payload version ${PAYLOAD_VERSION} (${PAIRING})`, version === PAYLOAD_VERSION, `version ${version}`);
  step("A and B show the same short code", shown.shortCodes?.popup === shown.shortCodes?.trusted && /\S/.test(shown.shortCodes?.popup ?? ""), brief(shown.shortCodes));
  const overCapRow = shown.offers?.find((o) => o.id === `grant-${OVER_CAP.replace(".", "-")}`);
  step("A: the pop-up is on the workspace's own host and names it", shown.origin === `https://${HOST}` && shown.host === true, shown.origin);
  step(`A: ${OVER_CAP} is shown but cannot be switched on (over the app's cap)`, overCapRow?.disabled === true && overCapRow.checked !== "true", JSON.stringify((shown.offers ?? []).map((o) => [o.id, o.label.replace(/\s+/g, " "), o.checked, o.disabled])));

  if (shown.error) throw shown.error;
  const complete = await signInFinished(page);
  step("complete: code redeemed, ID token verified", complete.ok === true, brief(complete));
  const attacked = await exchange;
  step("attack: the code offered by another registered app is refused", attacked.wrongClient.status === 400 && attacked.wrongClient.error === "invalid_grant", brief(attacked.wrongClient));
  step("attack: the code with a wrong PKCE verifier is refused", attacked.wrongVerifier.status === 400 && attacked.wrongVerifier.error === "invalid_grant", brief(attacked.wrongVerifier));
  const replay = await postToken(attacked.original.params);
  step("attack: the redeemed code replayed is refused", attacked.original.status === 200 && replay.status === 400 && replay.error === "invalid_grant", brief(replay));
  const session = complete.value;
  step(`the over-cap grant ${OVER_CAP} was never granted`, !session.grants.includes(OVER_CAP), session.grants.join(" "));

  const profile = await appStep(page, "fetchProfile", "signedIn");
  step("userinfo names the member", profile.ok && profile.value.preferred_username === MEMBER.username && !(profile.value.grants ?? []).includes(OVER_CAP), brief(profile));
  const renewed = await appStep(page, "renew", "signedIn", "renewed");
  step("renew rotates the refresh token", renewed.ok && renewed.value.refresh_token !== session.refresh_token, brief(renewed.ok));
  const wrongKey = await renewUnderAnotherKey(page, "renewed");
  step("attack: a renewal proved under another key is refused", refused(wrongKey, "invalid_dpop_proof"), brief(wrongKey));
  const again = await appStep(page, "renew", "renewed", "renewedAgain");
  step("the same renewal under the real key still works (the refusal was the key)", again.ok, brief(again.ok ? "ok" : again));
  const firstRefresh = endpoint.seen.find((r) => r.params.grant_type === "refresh_token" && r.params.refresh_token === session.refresh_token);
  const reuse = await postToken(firstRefresh.params);
  step("attack: a rotated refresh token reused is refused", reuse.status === 400 && reuse.error === "invalid_grant", brief(reuse));
  const familyAfter = await appStep(page, "renew", "renewedAgain", null);
  step("and its whole family is dead: the current refresh token is refused too", refused(familyAfter, "invalid_grant"), brief(familyAfter));
  const access = (await page.evaluate(() => window.e2e.sessions.renewedAgain.access_token));
  const revoke = await appStep(page, "revoke", "renewedAgain");
  step("revoke succeeds", revoke.ok, brief(revoke));
  const afterRevoke = await userinfoWith(access);
  step("attack: the access token after revoke is refused", afterRevoke.status === 401 && afterRevoke.error === "invalid_token", brief(afterRevoke));

  const devicesAfter = await deviceLabels(trusted.page);
  const added = devicesAfter.filter((label) => !devicesBefore.includes(label));
  const notWithdrawn = shown.errors.filter((e) => e.includes("was not withdrawn"));
  if (PAIRING === "device") {
    step(`B: exactly one device was added, labelled "${POPUP_DEVICE}"`, devicesAfter.length === devicesBefore.length + 1 && added.length === 1 && added[0] === POPUP_DEVICE, brief(devicesAfter));
  } else {
    step(`B: the approver said it signs in a window for ${new URL(APP_ORIGIN).host} and adds no device`, (shown.approverText ?? "").includes(`This signs in a window for ${new URL(APP_ORIGIN).host}`) && (shown.approverText ?? "").includes("doesn't add a device"), (shown.approverText ?? "").slice(0, 300));
    step("B: no device was added", devicesAfter.length === devicesBefore.length && added.length === 0, brief(devicesAfter));
    step("A: the window withdrew itself, with no warning", notWithdrawn.length === 0, brief(notWithdrawn));
  }
  const kept = (await contextA.storageState({ indexedDB: true })).origins.filter((o) => o.origin === `https://${HOST}`);
  const hostWrites = writes.filter((w) => w.origin === `https://${HOST}`);
  step("A: the pop-up wrote nothing to localStorage, sessionStorage or IndexedDB", hostWrites.length === 0 && kept.length === 0 && shown.sessionStorage === 0, brief({ hostWrites, kept, sessionStorage: shown.sessionStorage }));

  const contextC = await newContext();
  const { page: pageC } = await openApp(contextC, required("E2E_LIB_DIR"), stack.clientId, ASKED);
  const noBox = await withoutADropBox(contextC, pageC, MEMBER);
  step("negative: a consent page naming no drop box stops at no-drop-box and shows no code", noBox.stop === "no-drop-box" && noBox.showCode === 0, brief(noBox));
}
try {
  const running = flow();
  running.catch(() => null); // once aborted, its later failures (the browser closing under it) are not news
  await Promise.race([running, aborted]);
} catch (e) {
  if (!e.planned) {
    failed = true;
    console.error(String(e).slice(0, 2000));
    const shots = process.env.E2E_SHOTS;
    if (shots) {
      mkdirSync(shots, { recursive: true });
      writeFileSync(`${shots}/wrangler.log`, stack.log());
    }
    let n = 0;
    for (const context of browser.contexts()) for (const p of context.pages()) {
      console.error(`--- ${p.url()}\n${(await p.evaluate(() => document.body.innerText).catch(() => "")).slice(0, 1200)}`);
      if (shots) await p.screenshot({ path: `${shots}/failure-${n++}.png`, fullPage: true }).catch(() => null);
    }
  } else console.log(e.message);
} finally {
  await browser.close();
  await stack.stop();
}
const red = steps.filter((s) => !s.ok).length;
console.log(`${steps.length - red}/${steps.length} steps passed${failed ? ", then the run ended early" : ""}`);
// Checked last and independently: a step that swallowed a refused request cannot make this pass.
const outside = violations();
for (const v of outside) console.error(`ABORTED  ${v.message} (at ${v.stage})`);
process.exit(outside.length > 0 ? 3 : failed || red > 0 || uncaught.length > 0 ? 1 : 0);
