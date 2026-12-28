/**
 * What a tenant's object answers a resume of a session it no longer holds, having been unloaded
 * and loaded again: `NotHeld`. The agent leaves an account to another agent of its device on any
 * answer that shows a session (citadel-internal-service, kernel/reconnect/taken_over.rs), so an
 * object that only restarted must never give one.
 *
 *   node resume-after-restart.mjs <persist-dir>
 *
 * Starts `wrangler dev` itself, as durable.mjs does, with a client signed in and idle across the
 * restart; stopping every workerd process is what an eviction leaves of the object's memory.
 */
process.env.LOG_FILTER = "citadel=info";
const { check, client, DEV_OVERRIDES, provision, secret, startWrangler, stopWrangler, verdict } =
  await import("./proof-lib.mjs");

const [persistTo] = process.argv.slice(2);
if (!persistTo) {
  console.error("usage: node resume-after-restart.mjs <persist-dir>");
  process.exit(2);
}
const ANSWER_WITHIN_MS = 60_000;
const REFUSED = /the server refused(?: the reattach|, unsealed): (\w+)/g;

const heard = [];
for (const level of ["log", "info", "warn", "error", "debug"]) {
  const print = console[level].bind(console);
  console[level] = (...line) => {
    heard.push(line.join(" "));
    if (process.env.PROOF_VERBOSE || level === "log") print(...line);
  };
}
const refusals = () => heard.flatMap((line) => [...line.matchAll(REFUSED)].map(([, reason]) => reason));

const results = [];
let wrangler = null;
let c = null;
try {
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  await provision("acme");
  c = await client("acme");
  const [username, password] = [`resume${Date.now()}`, secret()];
  await c.register(username, password);
  await c.connect(username, password);

  await stopWrangler(wrangler);
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  const deadline = Date.now() + ANSWER_WITHIN_MS;
  while (refusals().length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
  const answered = refusals();
  check(results, "the reloaded object holds no session", answered.length > 0 && answered.every((reason) => reason === "NotHeld"), answered.join(", ") || "no answer");
} catch (e) {
  check(results, "proof ran to completion", false, e?.stack ?? String(e));
} finally {
  if (c !== null) await c.shutdown().catch(() => {});
  if (wrangler !== null) await stopWrangler(wrangler);
}
process.exit(verdict("RESUME-AFTER-RESTART", results));
