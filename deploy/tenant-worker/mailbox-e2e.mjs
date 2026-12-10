/**
 * The mailbox end to end: two real Citadel clients (the wasm proof client) against the tenant's
 * Durable Object under `wrangler dev`, speaking the server operations on their C2S channels.
 *
 *   node mailbox-e2e.mjs <persist-dir>
 *
 * Bob publishes his device key and goes offline; Alice deposits into his mailbox; the server
 * restarts (every workerd process, so only the object's storage survives); Bob logs back in,
 * takes Alice's message, acks it, and the next take is empty. A deposit naming Bob as its sender
 * is refused, so the server checks whose envelope it holds. Local mode only: nothing is deployed,
 * and the only secret is Cloudflare's public always-pass Turnstile testing secret (proof-lib.mjs).
 */
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { check, client, DEV_OVERRIDES, provision, secret, short, startWrangler, stopWrangler, verdict } from "./proof-lib.mjs";

const require = createRequire(import.meta.url);
const frames = require("./proof-client/pkg/citadel_tenant_proof_client.js");

const persistTo = process.argv[2];
if (!persistTo) {
  console.error("usage: node mailbox-e2e.mjs <persist-dir>");
  process.exit(2);
}
const tenant = "mailbox";
const REPLY_MS = 15_000;
const results = [];
let nextId = 1n;
let wrangler = null;
const clients = [];

/** What server-wasm `mailbox.rs` logged of a notice the object refused or could not be told. */
const refusedNotices = (output) => output.split("\n").filter((line) => /\[tenant\] mailbox \S+ failed/.test(line));

/** One request frame out, its reply back as JSON; a reply to another id is a failure. */
async function op(c, build) {
  const id = nextId++;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no reply to request ${id} in ${REPLY_MS} ms`)), REPLY_MS);
  });
  try {
    const reply = JSON.parse(frames.read_frame(await Promise.race([c.server_frame(build(id)), timeout])));
    if (BigInt(reply.id ?? -1) !== id) throw new Error(`expected the reply to ${id}, got ${short(reply)}`);
    return reply;
  } finally {
    clearTimeout(timer);
  }
}

async function account(name) {
  const c = await client(tenant);
  clients.push(c);
  const username = `${name}${Date.now()}`;
  const password = secret();
  await c.register(username, password);
  // The server takes only a key certified under an identity the account published (its key check
  // fails closed), so the account publishes one and vouches for its device's key, as the agent does.
  const signedIn = JSON.parse(await c.connect_vouched(username, password, randomBytes(32)));
  const cid = BigInt(signedIn.cid);
  const published = await op(c, (id) => frames.frame_publish(id, Buffer.from(signedIn.key_hex, "hex")));
  check(results, `${name} published a device key`, published.ok?.published === true, short(published));
  const listed = await op(c, (id) => frames.frame_devices(id, cid));
  const device = listed.ok?.devices?.[0];
  check(results, `${name}'s device is listed`, typeof device === "string" && listed.ok.devices.length === 1, short(listed));
  return { c, username, password, cid, device };
}

try {
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);
  await provision(tenant);
  const alice = await account("alice");
  const bob = await account("bob");
  await bob.c.disconnect();

  const body = randomBytes(24);
  const messageId = randomBytes(16).toString("hex");
  const deposited = await op(alice.c, (id) => frames.frame_deposit(id, alice.device, bob.device, messageId, 1n, body));
  const cursor = deposited.ok?.deposited;
  check(results, "Alice deposited into offline Bob's mailbox", typeof cursor === "number" && cursor > 0, short(deposited));

  const forged = await op(alice.c, (id) =>
    frames.frame_deposit(id, bob.device, bob.device, randomBytes(16).toString("hex"), 1n, body));
  check(results, "a deposit naming Bob as its sender is refused", forged.refused === "NotYours", short(forged));
  await alice.c.disconnect();
  // The node tells the object of a deposit before it replies (multipath `store_for`), so by now a
  // notice the object refused, one naming no device's box (mailbox-wake.mjs), has been logged.
  const toldOfDeposit = refusedNotices(wrangler.output());
  check(results, "the object took the deposit's wake-up notice", toldOfDeposit.length === 0, toldOfDeposit.join(" | "));

  await stopWrangler(wrangler);
  wrangler = await startWrangler(persistTo, DEV_OVERRIDES);

  await bob.c.connect(bob.username, bob.password);
  const taken = await op(bob.c, (id) => frames.frame_take(id, 0n, 10));
  const items = taken.ok?.taken ?? [];
  const item = items[0];
  check(
    results,
    "after the restart Bob takes exactly Alice's message",
    items.length === 1 && item.id === messageId && item.from === alice.device && item.ct === body.toString("hex"),
    short(taken),
  );
  const acked = await op(bob.c, (id) => frames.frame_ack(id, BigInt(item?.cursor ?? 0)));
  check(results, "Bob acked it", acked.ok?.acked === true, short(acked));
  const again = await op(bob.c, (id) => frames.frame_take(id, 0n, 10));
  check(results, "after the ack his mailbox is empty", Array.isArray(again.ok?.taken) && again.ok.taken.length === 0, short(again));
  const toldOfAck = refusedNotices(wrangler.output());
  check(results, "the object took the ack's notice", toldOfAck.length === 0, toldOfAck.join(" | "));
  const directory = await op(bob.c, (id) => frames.frame_devices(id, alice.cid));
  check(results, "the directory still lists Alice's device after the restart", directory.ok?.devices?.[0] === alice.device, short(directory));
} catch (e) {
  check(results, "the run completed", false, e?.stack ?? String(e));
} finally {
  for (const c of clients) await c.shutdown().catch(() => {});
  if (wrangler) await stopWrangler(wrangler);
}
process.exit(verdict("mailbox end to end", results));
