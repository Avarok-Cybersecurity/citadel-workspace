/**
 * The browser half: a real Chromium opens the example app (https://notes.example, served from
 * example/ and the library's wasm-pack build), the app runs the library, the library opens the
 * consent pop-up on the workspace's own host, and a person signs in and allows. The workspace
 * host resolves to the local `wrangler dev` (--host-resolver-rules), so nothing between the
 * page and the worker is simulated. Token, renew and revoke requests are recorded as they pass,
 * for the HTTP-level attack cases (attacks.mjs).
 */
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { APP_ORIGIN, HOST, OWNER } from "./stack.mjs";

const EXAMPLE = fileURLToPath(new URL("./example/", import.meta.url));
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm" };
// Test bounds (PCND): a debug-free release stack on a loaded machine.
const STEP_MS = 90_000;

function serveFile(route, file) {
  return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) });
}

export async function openBrowser(port) {
  const browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}`, "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults"],
  });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  return { browser, context };
}

/** Records every form POST to the workspace's token endpoint: `{body, status}`. */
export async function recordTokenRequests(context) {
  const seen = [];
  await context.route(`https://${HOST}/.citadel/oauth/token`, async (route) => {
    const response = await route.fetch();
    seen.push({ body: route.request().postData(), status: response.status(), answer: await response.text() });
    await route.fulfill({ response });
  });
  return seen;
}

export async function openApp(context, libDir, clientId, grants) {
  await context.route(`${APP_ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/lib/")) return serveFile(route, join(libDir, path.slice("/lib/".length)));
    return serveFile(route, join(EXAMPLE, path === "/" ? "index.html" : path.slice(1)));
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const query = new URLSearchParams({ workspace: `https://${HOST}`, client: clientId, grants: JSON.stringify(grants) });
  await page.goto(`${APP_ORIGIN}/?${query}`);
  await page.waitForFunction(() => window.e2e?.ready === true || window.e2e?.log?.some((l) => !l.ok), null, { timeout: STEP_MS });
  return { page, errors };
}

/** Clicks "Sign in", signs in in the pop-up, then Allow (or Cancel). Returns what the pop-up showed. */
export async function signInThroughPopup(context, page, { allow }) {
  const opened = context.waitForEvent("page", { timeout: STEP_MS });
  await page.click("#sign-in");
  const popup = await opened;
  const popupErrors = [];
  popup.on("pageerror", (e) => popupErrors.push(String(e)));
  popup.on("console", (m) => { if (m.type() === "error") popupErrors.push(m.text()); });
  await popup.waitForSelector("#consent-username", { timeout: STEP_MS });
  const shown = { url: popup.url(), origin: await popup.evaluate(() => location.origin) };
  await popup.fill("#consent-username", OWNER.username);
  await popup.fill("#consent-password", OWNER.password);
  await popup.getByRole("button", { name: "Continue" }).click();
  const allowButton = popup.getByRole("button", { name: "Allow", exact: true });
  await allowButton.waitFor({ state: "visible", timeout: STEP_MS });
  shown.offers = await popup.getByRole("switch").evaluateAll((switches) =>
    switches.map((s) => ({ label: s.getAttribute("aria-label") ?? s.closest("li")?.innerText ?? "", checked: s.getAttribute("aria-checked"), disabled: s.hasAttribute("disabled") })));
  shown.host = await popup.evaluate(() => document.body.innerText.includes(location.host));
  if (allow) await allowButton.click();
  else await popup.getByRole("button", { name: "Cancel" }).click();
  shown.errors = popupErrors;
  return shown;
}

export async function flowFinished(page) {
  await page.waitForFunction(() => window.e2e?.done !== undefined, null, { timeout: STEP_MS });
  await page.evaluate(() => window.e2e.done);
  return page.evaluate(() => ({ log: window.e2e.log, session: window.e2e.session, renewed: window.e2e.renewed, profile: window.e2e.profile, issuer: window.e2e.issuer }));
}
