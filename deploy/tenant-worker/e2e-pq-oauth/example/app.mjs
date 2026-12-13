// The example app: the library's own JS API, nothing else. The driver (browser-flow.mjs) reads
// window.e2e and clicks the button; every library call below is what an app makes.
import init, { CitadelSignIn } from "/lib/citadel_pq_oauth_web.js";

const params = new URLSearchParams(location.search);
const failure = (e) => ({ ok: false, kind: e?.kind ?? null, reason: e?.reason ?? null, message: String(e?.message ?? e) });
const e2e = { log: [] };
window.e2e = e2e;

async function run(name, call) {
  try {
    const value = await call();
    e2e.log.push({ name, ok: true, value });
    return value;
  } catch (e) {
    e2e.log.push({ name, ...failure(e) });
    throw e;
  }
}

await init();
const citadel = await run("prepare", () => CitadelSignIn.prepare({
  workspaceUrl: params.get("workspace"),
  clientId: params.get("client"),
  response: { mode: "web_message", origin: location.origin },
  issuerPin: null,
  clockSkewS: 60,
}));
e2e.issuer = citadel.issuer;
e2e.fingerprint = citadel.issuerFingerprint;

document.getElementById("sign-in").addEventListener("click", () => {
  const grants = JSON.parse(params.get("grants"));
  // Synchronous inside the click, as the library requires.
  const pending = citadel.beginSignIn(grants);
  e2e.done = (async () => {
    const session = await run("complete", () => citadel.complete(pending));
    e2e.session = session;
    e2e.profile = await run("fetchProfile", () => citadel.fetchProfile(session));
    const renewed = await run("renew", () => citadel.renew(session));
    e2e.renewed = renewed;
    e2e.profileAfterRenew = await run("fetchProfile after renew", () => citadel.fetchProfile(renewed));
    await run("revoke", () => citadel.revoke(renewed));
    await run("fetchProfile after revoke", () => citadel.fetchProfile(renewed)).catch(() => null);
    await run("renew after revoke", () => citadel.renew(renewed)).catch(() => null);
  })().catch(() => null);
});
e2e.ready = true;
