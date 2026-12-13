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
import { APP_ORIGIN, at, HOST, UI_HOST } from "./stack.mjs";

const EXAMPLE = fileURLToPath(new URL("./example/", import.meta.url));
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm" };
// Test bounds (PCND): a debug-free release stack on a loaded machine.
const STEP_MS = 90_000;

/**
 * Sends an intercepted browser request on to the local worker and resolves
 * `{status, headers, body}` for route.fulfill. Never route.fetch(): Playwright makes that request
 * from Node with real DNS, not Chromium's host map, so it would reach production's
 * *.work.avarok.net. This goes through Node's fetch, which local-hosts.mjs pins to 127.0.0.1.
 */
export async function forward(request) {
  const url = new URL(request.url());
  const headers = Object.fromEntries(Object.entries(request.headers()).filter(([name]) => !["host", "content-length", "connection"].includes(name)));
  const res = await fetch(at(url.host, url.pathname + url.search), { method: request.method(), headers, body: request.postDataBuffer() ?? undefined, redirect: "manual" });
  const body = Buffer.from(await res.arrayBuffer());
  // fetch has already decoded the body, so its encoding and length no longer describe it.
  const answered = Object.fromEntries([...res.headers].filter(([name]) => !["content-encoding", "content-length"].includes(name)));
  return { status: res.status, headers: answered, body };
}

function serveFile(route, file) {
  return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) });
}

/**
 * Chromium with the workspace's two hosts resolved to the local `wrangler dev` and every other name
 * refused, local.avarok.net (the installed agent's :12345) included: nothing here reaches a real
 * agent or production. The example app needs no name: context.route answers it.
 */
export async function openBrowser(port) {
  const rules = [UI_HOST, HOST].map((host) => `MAP ${host} 127.0.0.1:${port}`).concat("MAP * ~NOTFOUND").join(", ");
  const browser = await chromium.launch({
    args: [`--host-resolver-rules=${rules}`, "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults"],
  });
  return { browser, newContext: () => browser.newContext({ ignoreHTTPSErrors: true }) };
}

/**
 * Every form POST to the workspace's token endpoint passes through here: recorded as
 * `{params, status, answer}`, or handed to a one-shot interceptor (attacks.mjs) that decides what
 * reaches the worker. `intercept(test, handler)`: the first request whose params satisfy `test`
 * goes to `handler(route, params)` instead of straight through.
 */
export async function tokenEndpoint(context) {
  const seen = [];
  const pending = [];
  await context.route(`https://${HOST}/.citadel/oauth/token`, async (route) => {
    // Only the app's own requests: anything else (the CORS probes) meets the browser's real checks.
    if (route.request().headers().origin !== APP_ORIGIN) return route.fallback();
    const params = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ""));
    const at = pending.findIndex((p) => p.test(params));
    if (at !== -1) {
      const [{ handler }] = pending.splice(at, 1);
      return handler(route, params);
    }
    const response = await forward(route.request());
    seen.push({ params, status: response.status, answer: response.body.toString("utf8") });
    await route.fulfill(response);
  });
  return { seen, intercept: (test, handler) => pending.push({ test, handler }) };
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

/**
 * Records every write the workspace host's pages make to localStorage, sessionStorage or
 * IndexedDB, as it happens, so a write the pop-up undoes before it closes is still seen.
 */
export async function watchStorageWrites(context) {
  const writes = [];
  await context.exposeBinding("__e2eStorageWrite", ({ frame }, kind, detail) => { writes.push({ origin: new URL(frame.url()).origin, kind, detail }); });
  await context.addInitScript((host) => {
    if (location.host !== host) return;
    const report = (kind, detail) => { void window.__e2eStorageWrite(kind, String(detail)); };
    for (const name of ["setItem", "removeItem", "clear"]) {
      const real = Storage.prototype[name];
      Storage.prototype[name] = function (...args) { report(`${this === window.sessionStorage ? "sessionStorage" : "localStorage"}.${name}`, args[0]); return real.apply(this, args); };
    }
    for (const name of ["open", "deleteDatabase"]) {
      const real = IDBFactory.prototype[name];
      IDBFactory.prototype[name] = function (...args) { report(`indexedDB.${name}`, args[0]); return real.apply(this, args); };
    }
  }, HOST);
  return writes;
}

/** Opens the pop-up from the app and tries `member`'s password; resolves at "use a device", clicked. */
async function passwordThenDevice(context, page, member) {
  const opened = context.waitForEvent("page", { timeout: STEP_MS });
  await page.click("#sign-in");
  const popup = await opened;
  const shown = { errors: [] };
  // Printed as they happen, so a pop-up that stops says why even when a wait then times out.
  const note = (line) => { shown.errors.push(line); console.error(`popup: ${line.slice(0, 400)}`); };
  popup.on("pageerror", (e) => note(String(e)));
  // The drop box answers 404 to /hello until the other device has written it: polling, not failure.
  const polling = (url) => /\/pair\/v1\/[0-9a-f]+\/hello$/.test(url);
  popup.on("console", (m) => {
    if ((m.type() === "error" || m.type() === "warning") && !(m.text().includes("status of 404") && polling(m.location().url))) note(`${m.type()} ${m.text()}`);
  });
  popup.on("requestfailed", (r) => note(`request failed ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  popup.on("response", (r) => { if (r.status() >= 400 && !(r.status() === 404 && polling(r.url()))) note(`${r.status()} ${r.request().method()} ${r.url()}`); });
  popup.on("websocket", (ws) => { note(`websocket ${ws.url()}`); ws.on("close", () => note(`websocket closed ${ws.url()}`)); });
  popup.on("close", () => { shown.closed = true; });
  await popup.waitForSelector("#consent-username", { timeout: STEP_MS });
  shown.origin = await popup.evaluate(() => location.origin);
  await popup.fill("#consent-username", member.username);
  await popup.fill("#consent-password", member.password);
  await popup.getByRole("button", { name: "Continue" }).click();
  // The button is always there; a refused password marks it as the way on (data-offered).
  const withDevice = popup.locator('[data-testid="consent-with-device"][data-offered="true"]');
  await withDevice.waitFor({ timeout: STEP_MS });
  shown.refusal = await popup.evaluate(() => document.body.innerText);
  await withDevice.click();
  return { popup, shown };
}

/**
 * The cheap negative case: the consent page as served, but with its citadel-pairing-origin tag
 * emptied, as a deployment that never filled it would serve it. Resolves the stop the pop-up shows.
 */
export async function withoutADropBox(context, page, member) {
  await context.route(`https://${HOST}/.citadel/authorize*`, async (route) => {
    const response = await forward(route.request());
    const html = response.body.toString("utf8");
    const emptied = html.replace(/<meta[^>]*name="citadel-pairing-origin"[^>]*>/, '<meta name="citadel-pairing-origin" content="" />');
    if (emptied === html) throw new Error("the consent page has no filled citadel-pairing-origin tag to empty");
    await route.fulfill({ ...response, body: emptied });
  });
  const { popup } = await passwordThenDevice(context, page, member);
  const stopped = popup.getByTestId("pairing-stopped");
  const showCode = popup.getByTestId("pairing-show-code");
  await stopped.or(showCode).first().waitFor({ timeout: STEP_MS });
  return { stop: (await stopped.count()) > 0 ? await stopped.getAttribute("data-stop") : null, showCode: await showCode.count() };
}

/**
 * Clicks "Sign in" in the app; in the pop-up, signs in as `member`, which this fresh browser does
 * not hold (no_such_account), so it takes "Use a device you're signed in on": shows its pairing
 * code, hands it to `pair(code)` (the trusted device, which resolves `{shortCode, confirm}`),
 * compares the short codes on both screens and confirms on both, continues as the paired member,
 * then answers the consent screen with Allow (or Cancel). Returns what the pop-up showed.
 */
export async function signInByPairing(context, page, member, pair, options) {
  const { popup, shown } = await passwordThenDevice(context, page, member);
  // Whatever happens, the caller gets what was seen: a step that broke later still has its evidence.
  try {
    await pairThenConsent(popup, shown, pair, options);
  } catch (e) {
    shown.error = e;
  }
  return shown;
}

async function pairThenConsent(popup, shown, pair, { allow }) {
  await popup.getByTestId("pairing-show-code").click();
  const codeText = popup.getByTestId("pairing-code-text");
  // The text form sits in a closed <details> under the QR code, as a person finds it.
  await popup.locator("details > summary").filter({ hasText: "Copy the code as text" }).click({ timeout: STEP_MS });
  await codeText.waitFor({ timeout: STEP_MS });
  shown.code = await codeText.inputValue();
  const trusted = await pair(shown.code);
  shown.approverText = trusted.dialogText;
  const short = popup.getByTestId("pairing-short-code");
  await short.waitFor({ timeout: STEP_MS });
  shown.shortCodes = { popup: (await short.innerText()).replace(/\s+/g, ""), trusted: trusted.shortCode };
  if (shown.shortCodes.popup !== shown.shortCodes.trusted) throw new Error("the short codes differ; not confirming");
  await Promise.all([popup.getByTestId("pairing-codes-match").click(), trusted.confirm()]);
  await popup.getByTestId("consent-device-paired").waitFor({ timeout: STEP_MS });
  shown.check = await popup.locator('iframe[src*="challenges.cloudflare.com"], .cf-turnstile').count();
  if (shown.check > 0) throw new Error("the pop-up asked for a human check; this tenant's admission says none is required");
  await popup.getByTestId("consent-device-continue").click();
  const allowButton = popup.getByRole("button", { name: "Allow", exact: true });
  await allowButton.waitFor({ state: "visible", timeout: STEP_MS });
  // Each row's switch is id'd by its grant (AllowStep: grant-<name with "." as "-">).
  shown.offers = await popup.getByRole("switch").evaluateAll((switches) =>
    switches.map((s) => ({ id: s.id, label: s.closest("li")?.innerText ?? "", checked: s.getAttribute("aria-checked"), disabled: s.hasAttribute("disabled") })));
  shown.host = await popup.evaluate(() => document.body.innerText.includes(location.host));
  shown.sessionStorage = await popup.evaluate(() => sessionStorage.length);
  if (allow) await allowButton.click();
  else await popup.getByRole("button", { name: "Cancel" }).click();
}

/** Resolves the app's `complete` result once the pop-up has answered. */
export async function signInFinished(page) {
  await page.waitForFunction(() => window.e2e?.done !== undefined, null, { timeout: STEP_MS });
  return page.evaluate(() => window.e2e.done);
}

/** Runs the app's step `name` on session `from` (kept as `into`); resolves `{ok, value | reason}`. */
export const appStep = (page, name, from, into) => Promise.race([
  page.evaluate(([n, f, i]) => window.e2e.step(n, f, i), [name, from, into]),
  new Promise((_, reject) => setTimeout(() => reject(new Error(`the app's ${name}(${from}) did not settle within ${STEP_MS} ms`)), STEP_MS).unref()),
]);
