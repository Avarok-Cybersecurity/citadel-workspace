#!/usr/bin/env node
/**
 * Holds every allocation a TURN server has left, and each one given back, until it is ended:
 * many people on one relay, as it sees them.
 *
 *   node fill-relay.mjs <IPv4> <UDP port> <file with the server's shared secret>
 */
import { readFileSync } from "node:fs";
import { turnCredential } from "../../../deploy/turn/probe/credentials.mjs";
import { connect, md5 } from "../../../deploy/turn/probe/links-node.mjs";
import { TurnClient } from "../../../deploy/turn/probe/turn-client.mjs";

const QUOTA_REACHED = 486;
const [ip, port, secret] = process.argv.slice(2);
if (!secret) throw new Error("usage: fill-relay.mjs <IPv4> <UDP port> <secret file>");
const credential = await turnCredential(readFileSync(secret, "utf8").trim(), "others", Math.floor(Date.now() / 1000) + 3600);

const held = [];
let said = null;
for (;;) {
  const link = await connect({ transport: "udp", ip, port: Number(port), family: 4 });
  const client = new TurnClient(link, { credential, md5, timeoutMs: 5000 });
  try {
    await client.allocate({ family: 4, transport: "udp" });
    held.push(client);
  } catch (why) {
    link.close();
    if (why.code !== QUOTA_REACHED) throw why;
    const now = `the relay takes no more: others hold ${held.length} of its allocations`;
    if (now !== said) console.log((said = now));
    await new Promise((done) => setTimeout(done, 500));
  }
}
