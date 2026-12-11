/** The checks and the rendered configuration against a real coturn: what it relays, and what it must not. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { udpPeer } from "../probe/links-node.mjs";
import { answersThroughRelay, relayBetween, relayToPeer } from "../probe/relay-check.mjs";
import { SECRET, soon, startCoturn } from "./coturn.mjs";

const OPTIONS = { timeoutMs: 3000, nowMs: () => performance.now() };
let server;
before(async () => { server = await startCoturn(); });
after(() => server.stop());

const using = async (clients, work) => {
  try {
    return await work(...clients);
  } finally {
    for (const c of clients) await c.close().catch(() => {});
  }
};
const refused = (code) => (e) => e.code === code || assert.fail(`${e.message}, not ${code}`);

for (const transport of ["udp", "tcp", "tls"]) {
  for (const family of [4, 6]) {
    test(`relays between two allocations, ${transport} over IPv${family}`, async () => {
      const pair = [await server.client(transport, { family }), await server.client("tcp", { family })];
      const r = await using(pair, (a, b) => relayBetween(a, b, { ...OPTIONS, family }));
      assert.equal(r.relayed.length, 2);
    });
  }
}

test("relays between an allocation and a plain UDP peer", async () => {
  const peer = await udpPeer({ family: 4, stun: server.stun(4), port: 0, timeoutMs: 3000 });
  try {
    await using([await server.client("udp")], (c) => relayToPeer(c, peer, { ...OPTIONS, family: 4 }));
  } finally {
    peer.close();
  }
});

test("another secret, an expired credential: refused", async () => {
  const allocate = (c) => c.allocate({ family: 4, transport: "udp" });
  await assert.rejects(using([await server.client("udp", { secret: `${SECRET}x` })], allocate), refused(401));
  await assert.rejects(using([await server.client("udp", { expiresAt: soon(-5) })], allocate), refused(401));
});

test("a call outlives the credential it began with", async () => {
  await using([await server.client("udp", { expiresAt: soon(2) })], async (c) => {
    await c.allocate({ family: 4, transport: "udp" });
    await sleep(3500);
    assert.equal(await c.refresh(600), 600);
    await c.permit({ ip: "127.0.0.1", port: 9 });
  });
});

test("nothing is relayed to a private, loopback, link-local, metadata or multicast address", async () => {
  const denied = {
    4: ["10.1.2.3", "100.64.0.1", "127.0.0.2", "169.254.169.254", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.251", "255.255.255.255", "0.0.0.0", "0.0.0.1"],
    // The second to fourth carry 127.0.0.2, 10.0.0.1 and 169.254.169.254 inside IPv6.
    6: ["::", "::ffff:7f00:2", "::ffff:a00:1", "64:ff9b::a9fe:a9fe", "2001::1", "2002:a00:1::1", "fd00::1", "fe80::1", "ff02::1"],
  };
  // The control: an over-wide range denies these, and then no call is relayed at all.
  const allowed = { 4: ["1.1.1.1", "15.204.112.112", "223.255.255.255"], 6: ["2606:4700:4700::1111", "2604:2dc0:202:300::3b2e", "2400::1"] };
  for (const family of [4, 6]) {
    await using([await server.client("tcp", { family })], async (c) => {
      await c.allocate({ family, transport: "udp" });
      for (const ip of denied[family]) await assert.rejects(c.permit({ ip, port: 80 }), refused(403), ip);
      for (const ip of allowed[family]) await c.permit({ ip, port: 80 });
    });
  }
});

test("TCP is never relayed, so no web or SSH port can be reached through us", async () => {
  await assert.rejects(using([await server.client("tcp")], (c) => c.allocate({ family: 4, transport: "tcp" })), (e) => e.code === 442 || e.code === 403 || assert.fail(e.message));
});

test("knocking through the relay hears a listener that answers, and silence otherwise", async () => {
  await using([await server.client("tcp")], async (c) => {
    await c.allocate({ family: 4, transport: "udp" });
    const listener = server.stun(4);
    await c.permit(listener);
    // Here nothing stops coturn reaching its own listener. In production nftables does.
    assert.equal(await answersThroughRelay(c, listener, 2000), true);
    assert.equal(await answersThroughRelay(c, { ...listener, port: 9 }, 700), false);
  });
});

test("one member's allocations are limited, across credentials, and another's are not affected", async () => {
  const small = await startCoturn({ settings: { "user-quota": 2 } });
  const open = [];
  const allocate = async (label, expiresAt) => {
    const c = await small.client("udp", { label, expiresAt });
    open.push(c);
    return c.allocate({ family: 4, transport: "udp" });
  };
  try {
    await allocate("t.alice", soon(100));
    await allocate("t.alice", soon(200));
    await assert.rejects(allocate("t.alice", soon(300)), refused(486));
    await allocate("t.bob", soon(100));
  } finally {
    for (const c of open) await c.close().catch(() => {});
    await small.stop();
  }
});

test("a stopped server fails the check instead of hanging it", async () => {
  const gone = await startCoturn();
  const udp = await gone.client("udp", { timeoutMs: 800 });
  await gone.stop();
  await assert.rejects(using([udp], (c) => c.allocate({ family: 4, transport: "udp" })), /no answer in 800 ms/);
  await assert.rejects(gone.client("tcp", { timeoutMs: 800 }));
});
