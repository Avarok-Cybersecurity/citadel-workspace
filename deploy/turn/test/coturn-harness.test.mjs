/** The ports the real-coturn tests start on (coturn.mjs): free on UDP as well as TCP. */
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { once } from "node:events";
import net from "node:net";
import { test } from "node:test";
import { freePort } from "./coturn.mjs";

async function held(port, take) {
  const udp = dgram.createSocket("udp4").bind(port, "127.0.0.1");
  await once(udp, "listening");
  const tcp = net.createServer().listen(port + 1, "127.0.0.1");
  await once(tcp, "listening");
  try { return await take(); } finally { udp.close(); tcp.close(); }
}

test("a port held on UDP alone, or on TCP alone, is passed over", async () => {
  let first = await freePort();
  while ((await freePort([first + 1, first + 2])) !== first + 1) first = await freePort();
  await held(first, async () => assert.equal(await freePort([first, first + 1, first + 2]), first + 2));
});

test("the ports are outside the systems' ephemeral ranges and coturn's relayed one", async () => {
  for (let i = 0; i < 50; i++) {
    const port = await freePort();
    assert.ok(port >= 20000 && port < 32768, String(port));
  }
});
