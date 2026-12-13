// node --test deploy/tenant-worker/e2e-pq-oauth/loopback-only.test.mjs
// The guard itself: loopback connects go through; a TEST-NET literal and a name that resolves off
// this machine are refused before any connection attempt (no 'connectionAttempt', no SYN).
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { LoopbackOnlyViolation, violations } from "./loopback-only.mjs";

// Test bound (PCND): a refusal is immediate; anything near this means a real attempt was made.
const REFUSAL_MS = 2_000;

/** Connects with `options`; resolves `{error, attempts, ms}` once it connects or fails. */
function attempt(options) {
  return new Promise((resolve) => {
    const started = Date.now();
    const attempts = [];
    const socket = net.connect(options);
    // Bounded: with no guard a TEST-NET connect never answers, and that must read as a failure here.
    const timer = setTimeout(() => { socket.destroy(); resolve({ error: new Error(`no refusal within ${REFUSAL_MS} ms`), attempts, ms: Date.now() - started }); }, REFUSAL_MS);
    socket.on("close", () => clearTimeout(timer));
    socket.on("connectionAttempt", (ip) => attempts.push(ip));
    socket.on("connect", () => { socket.destroy(); resolve({ error: null, attempts, ms: Date.now() - started }); });
    socket.on("error", (error) => resolve({ error, attempts, ms: Date.now() - started }));
  });
}

test("a connect to 127.0.0.1 is allowed", async () => {
  const server = net.createServer((s) => s.end());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { error } = await attempt({ host: "127.0.0.1", port: server.address().port });
    assert.equal(error, null);
  } finally {
    server.close();
  }
});

test("a name resolving to loopback is allowed", async () => {
  const server = net.createServer((s) => s.end());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const lookup = (_h, _o, cb) => cb(null, "127.0.0.1", 4);
    const { error } = await attempt({ host: "loopback.test", port: server.address().port, lookup, autoSelectFamily: false });
    assert.equal(error, null);
  } finally {
    server.close();
  }
});

test("a TEST-NET literal (192.0.2.1) is refused before any attempt", async () => {
  const before = violations().length;
  const { error, attempts, ms } = await attempt({ host: "192.0.2.1", port: 443 });
  assert.ok(error instanceof LoopbackOnlyViolation, String(error));
  assert.equal(error.message, "LoopbackOnlyViolation: 192.0.2.1 -> 192.0.2.1");
  assert.deepEqual(attempts, []);
  assert.ok(ms < REFUSAL_MS, `${ms} ms`);
  assert.equal(violations().length, before + 1);
});

test("the (port, host) form is checked too", async () => {
  const { error, attempts } = await new Promise((resolve) => {
    const attempts = [];
    const socket = new net.Socket();
    socket.on("connectionAttempt", (ip) => attempts.push(ip));
    socket.on("error", (error) => resolve({ error, attempts }));
    setTimeout(() => { socket.destroy(); resolve({ error: new Error(`no refusal within ${REFUSAL_MS} ms`), attempts }); }, REFUSAL_MS).unref();
    socket.connect(443, "192.0.2.1");
  });
  assert.ok(error instanceof LoopbackOnlyViolation, String(error));
  assert.deepEqual(attempts, []);
});

for (const autoSelectFamily of [false, true]) {
  test(`a hostname resolving off this machine is refused before any attempt (autoSelectFamily ${autoSelectFamily})`, async () => {
    const lookup = (_h, options, cb) => (options?.all ? cb(null, [{ address: "192.0.2.1", family: 4 }]) : cb(null, "192.0.2.1", 4));
    const { error, attempts, ms } = await attempt({ host: "elsewhere.test", port: 443, lookup, autoSelectFamily });
    assert.ok(error instanceof LoopbackOnlyViolation, String(error));
    assert.equal(error.message, "LoopbackOnlyViolation: elsewhere.test -> 192.0.2.1");
    assert.deepEqual(attempts, []);
    assert.ok(ms < REFUSAL_MS, `${ms} ms`);
  });
}

test("a name resolving to loopback and elsewhere is refused (any outside answer)", async () => {
  const lookup = (_h, options, cb) => (options?.all ? cb(null, [{ address: "127.0.0.1", family: 4 }, { address: "192.0.2.1", family: 4 }]) : cb(null, "192.0.2.1", 4));
  const { error, attempts } = await attempt({ host: "mixed.test", port: 443, lookup, autoSelectFamily: true });
  assert.ok(error instanceof LoopbackOnlyViolation, String(error));
  assert.deepEqual(attempts, []);
});

test("fetch (undici) to a TEST-NET literal is refused by the guard", async () => {
  const failure = await fetch("http://192.0.2.1:8080/", { signal: AbortSignal.timeout(REFUSAL_MS) }).then(() => null, (e) => e);
  assert.ok(failure, "fetch must fail");
  assert.ok(failure.cause instanceof LoopbackOnlyViolation, String(failure.cause ?? failure));
});
