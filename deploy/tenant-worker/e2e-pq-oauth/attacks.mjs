/**
 * The HTTP-level attack cases, each against the real worker and server wasm, sat between the
 * library's own calls (example/app.mjs steps). An attacker here holds what a network observer or
 * a leaked log would: the exact requests the library made, recorded as they passed.
 */
import { appStep, forward } from "./browser-flow.mjs";
import { APP_ORIGIN, at, HOST } from "./stack.mjs";

const TOKEN = "/.citadel/oauth/token";
const UNREGISTERED_ORIGIN = "https://evil.example";

/** A form POST to the token endpoint, as any client could send it; resolves `{status, error}`. */
export async function postToken(params) {
  const res = await fetch(at(HOST, TOKEN), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  const text = await res.text();
  let error = null;
  try { error = JSON.parse(text).error ?? null; } catch { error = `unparsed: ${text.slice(0, 120)}`; }
  return { status: res.status, error };
}

/**
 * Before the library's own code exchange reaches the worker, the same code is offered by another
 * registered app, then with a wrong PKCE verifier; then the library's request goes through
 * untouched. Resolves (after the exchange) `{wrongClient, wrongVerifier, original}`.
 */
export function attackTheCodeExchange(endpoint, otherClientId) {
  return new Promise((resolve) => {
    endpoint.intercept((p) => p.grant_type === "authorization_code", async (route, params) => {
      const wrongClient = await postToken({ ...params, client_id: otherClientId });
      const flipped = params.code_verifier.slice(0, -1) + (params.code_verifier.endsWith("A") ? "B" : "A");
      const wrongVerifier = await postToken({ ...params, code_verifier: flipped });
      const response = await forward(route.request());
      await route.fulfill(response);
      resolve({ wrongClient, wrongVerifier, original: { params, status: response.status } });
    });
  });
}

const KEYS_DB = "citadel-pq-oauth";

/** Overwrites every DPoP seed the app's library keeps with other bytes; resolves the originals. */
const swapSeeds = (page) => page.evaluate((db) => new Promise((resolve, reject) => {
  const open = indexedDB.open(db);
  open.onerror = () => reject(new Error("the library's key store did not open"));
  open.onsuccess = () => {
    const store = open.result.transaction("keys", "readwrite").objectStore("keys");
    const saved = [];
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return resolve(saved);
      saved.push({ key: c.key, value: Array.from(c.value) });
      c.update(crypto.getRandomValues(new Uint8Array(c.value.length)));
      c.continue();
    };
  };
}), KEYS_DB);

const restoreSeeds = (page, saved) => page.evaluate(([db, entries]) => new Promise((resolve, reject) => {
  const open = indexedDB.open(db);
  open.onerror = () => reject(new Error("the library's key store did not open"));
  open.onsuccess = () => {
    const tx = open.result.transaction("keys", "readwrite");
    for (const { key, value } of entries) tx.objectStore("keys").put(new Uint8Array(value), key);
    tx.oncomplete = () => resolve(entries.length);
  };
}), [KEYS_DB, saved]);

/**
 * The library renews `from` with its DPoP key replaced by another: a proof under the wrong key.
 * The real key is put back afterwards, so the session itself is unharmed. Resolves the refusal.
 */
export async function renewUnderAnotherKey(page, from) {
  const saved = await swapSeeds(page);
  if (saved.length !== 1) throw new Error(`expected the library to hold one DPoP key, found ${saved.length}`);
  try {
    return await appStep(page, "renew", from, null);
  } finally {
    await restoreSeeds(page, saved);
  }
}

/** A bearer GET of userinfo with `accessToken`; resolves `{status, error}`. */
export async function userinfoWith(accessToken) {
  const res = await fetch(at(HOST, "/.citadel/oauth/userinfo"), { headers: { authorization: `Bearer ${accessToken}` } });
  const body = await res.text();
  let error = null;
  try { error = JSON.parse(body).error ?? null; } catch { error = null; }
  return { status: res.status, error };
}

/**
 * The token endpoint called from a page on `origin` in the browser, as a cross-origin script
 * would: resolves `{readable, status}`. Unreadable (a CORS refusal) is what an unregistered
 * origin must get; the registered app's origin reads its answer.
 */
export async function tokenFromOrigin(context, origin, clientId) {
  await context.route(`${origin}/cors-probe`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>probe</title>" }));
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/cors-probe`);
    return await page.evaluate(async ([url, client]) => {
      try {
        // A well-formed exchange of a code that does not exist, for the registered app: the
        // kernel's CORS decision is per client, so the request has to name one.
        const form = { grant_type: "authorization_code", code: "not-a-code", code_verifier: "x".repeat(43), client_id: client };
        const res = await fetch(url, { method: "POST", body: new URLSearchParams(form) });
        return { readable: true, status: res.status };
      } catch (e) {
        return { readable: false, status: null, message: String(e) };
      }
    }, [`https://${HOST}${TOKEN}?cors-probe`, clientId]); // the query keeps it off tokenEndpoint's route
  } finally {
    await page.close();
  }
}

export { APP_ORIGIN, UNREGISTERED_ORIGIN };
