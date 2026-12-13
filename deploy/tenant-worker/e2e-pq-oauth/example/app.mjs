// The example app: the library's own JS API, nothing else. The click begins the sign-in (it must,
// for the pop-up), and every later library call is a step the driver asks for by name, so the
// attack cases (attacks.mjs) can sit between real calls. window.e2e holds what came back.
import init, { CitadelSignIn } from "/lib/citadel_pq_oauth_web.js";

const params = new URLSearchParams(location.search);
const failure = (e) => ({ ok: false, kind: e?.kind ?? null, reason: e?.reason ?? null, message: String(e?.message ?? e) });
const e2e = { log: [], sessions: {} };
window.e2e = e2e;

async function run(name, call) {
  try {
    const value = await call();
    e2e.log.push({ name, ok: true });
    return { ok: true, value };
  } catch (e) {
    const failed = { name, ...failure(e) };
    e2e.log.push(failed);
    return failed;
  }
}

await init();
const prepared = await run("prepare", () => CitadelSignIn.prepare({
  workspaceUrl: params.get("workspace"),
  clientId: params.get("client"),
  response: { mode: "web_message", origin: location.origin },
  issuerPin: null,
  clockSkewS: 60,
}));
const citadel = prepared.value;
e2e.issuer = citadel?.issuer;

document.getElementById("sign-in").addEventListener("click", () => {
  const grants = JSON.parse(params.get("grants"));
  // Synchronous inside the click, as the library requires.
  const pending = citadel.beginSignIn(grants);
  e2e.done = run("complete", () => citadel.complete(pending)).then((r) => {
    if (r.ok) e2e.sessions.signedIn = r.value;
    return r;
  });
});

/** `name` on the session called `from`; a session that comes back is kept as `into`. */
e2e.step = async (name, from, into) => {
  const session = e2e.sessions[from];
  if (session === undefined) return { name: `${name}(${from})`, ok: false, kind: "harness", reason: null, message: `no session "${from}": an earlier step failed` };
  const call = { fetchProfile: () => citadel.fetchProfile(session), renew: () => citadel.renew(session), revoke: () => citadel.revoke(session) }[name];
  const r = await run(`${name}(${from})`, call);
  if (r.ok && into) e2e.sessions[into] = r.value;
  return r;
};
e2e.ready = prepared.ok;
