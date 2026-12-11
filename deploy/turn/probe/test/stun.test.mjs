/** The codec against RFC 5769's published vector, and what it must refuse to read. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { turnCredential } from "../credentials.mjs";
import { md5 } from "../links-node.mjs";
import { attr, build, CLASS, concat, Framer, ipBytes, METHOD, parse, sameAddress, verifies } from "../stun.mjs";

const hex = (s) => Uint8Array.from(Buffer.from(s.replace(/\s/g, ""), "hex"));
// RFC 5769 section 2.4: a request signed with long-term credentials.
const LONG_TERM = hex(`000100602112a44278ad3433c6ad72c029da412e
  00060012e3839ee38388e383aae38383e382afe382b90000
  0015001c662f2f3439396b39353464364f4c33346f4c39465354767936347341
  0014000b6578616d706c652e6f726700
  00080014f67024656dd64a3e02b8e0712e85c9a28ca89666`);
const longTermKey = () => md5(new TextEncoder().encode("マトリックス:example.org:TheMatrIX"));
const tid = new Uint8Array(12).fill(7);

test("builds RFC 5769's long-term credential request byte for byte, and verifies it", async () => {
  const attrs = [attr.username("マトリックス"), attr.nonce("f//499k954d6OL34oL9FSTvy64sA"), attr.realm("example.org")];
  const built = await build({ method: METHOD.binding, cls: CLASS.request, tid: LONG_TERM.slice(8, 20), attrs, key: await longTermKey() });
  assert.deepEqual(built, LONG_TERM);
  assert.equal(await verifies(parse(LONG_TERM), await longTermKey()), true);
});

test("a changed byte, another key and a missing signature do not verify", async () => {
  const changed = LONG_TERM.slice();
  changed[25] ^= 1;
  assert.equal(await verifies(parse(changed), await longTermKey()), false);
  assert.equal(await verifies(parse(LONG_TERM), new Uint8Array(16)), false);
  const unsigned = await build({ method: METHOD.binding, cls: CLASS.success, tid, attrs: [], key: null });
  assert.equal(await verifies(parse(unsigned), await longTermKey()), false);
});

test("what follows MESSAGE-INTEGRITY is not read: nothing signed it", async () => {
  const signed = await build({ method: METHOD.refresh, cls: CLASS.success, tid, attrs: [attr.lifetime(600)], key: tid });
  const forged = concat(signed, attr.realm("evil")());
  forged.set([0, forged.length - 20], 2);
  assert.equal(parse(forged).lifetime, 600);
  assert.equal(parse(forged).realm, undefined);
});

test("addresses survive both families", async () => {
  for (const ip of ["15.204.112.112", "2604:2dc0:202:300::3b2d", "::1"]) {
    const bytes = await build({ method: METHOD.send, cls: CLASS.indication, tid, attrs: [attr.peer({ ip, port: 50000 })], key: null });
    assert.ok(sameAddress(parse(bytes).peer, { ip, port: 50000 }), ip);
  }
  assert.ok(!sameAddress({ ip: "::1", port: 1 }, { ip: "::2", port: 1 }));
  for (const bad of ["", "1.2.3", "1.2.3.256", "turn1.avarok.net", "1::2::3", "1:2:3", "::12345"]) assert.throws(() => ipBytes(bad), /not an IP/, bad);
});

test("bytes that are not one whole message are not a message", async () => {
  const whole = await build({ method: METHOD.binding, cls: CLASS.request, tid, attrs: [attr.lifetime(1)], key: null });
  assert.equal(parse(whole).method, METHOD.binding);
  assert.equal(parse(whole.slice(0, -1)), null);
  assert.equal(parse(concat(whole, Uint8Array.of(0))), null);
  const overlong = whole.slice();
  overlong[23] = 200; // an attribute longer than its message
  assert.equal(parse(overlong), null);
});

test("a stream's messages are found however it is cut, and other bytes end it", async () => {
  const one = await build({ method: METHOD.binding, cls: CLASS.request, tid, attrs: [attr.lifetime(1)], key: null });
  const framer = new Framer();
  const got = [...concat(one, one, one)].flatMap((byte) => framer.push(Uint8Array.of(byte)));
  assert.deepEqual(got, [one, one, one]);
  assert.deepEqual(new Framer().push(concat(one, one)), [one, one]);
  assert.throws(() => new Framer().push(new TextEncoder().encode("HTTP/1.1 400 Bad Request\r\n")), /not STUN/);
});

test("a credential is coturn's: expiry:label, base64 HMAC-SHA1; a label that would break it is refused", async () => {
  const { createHmac } = await import("node:crypto");
  const made = await turnCredential("s3cret", "t1.m1", 1_800_000_000);
  assert.deepEqual(made, { username: "1800000000:t1.m1", credential: createHmac("sha1", "s3cret").update("1800000000:t1.m1").digest("base64") });
  await assert.rejects(turnCredential("s", "a:b", 1), /label/);
  await assert.rejects(turnCredential("s", "", 1), /label/);
  await assert.rejects(turnCredential("s", "a", 1.5), /whole Unix second/);
});
