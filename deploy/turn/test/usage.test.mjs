/** turn-usage.py reads what a real coturn logs, and counts each relayed byte once. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { relayBetween } from "../probe/relay-check.mjs";
import { startCoturn } from "./coturn.mjs";

const script = fileURLToPath(new URL("../server/turn-usage.py", import.meta.url));
const sum = (log) => JSON.parse(execFileSync("python3", [script, "sum"], { input: log, encoding: "utf8" }));
const [ours, theirs] = ["1".repeat(24), "2".repeat(24)];
const label = (workspace) => `${workspace}.${"f".repeat(24)}`;

test("each workspace's bytes, by its tag, from the log of a real relay", async () => {
  const server = await startCoturn();
  try {
    const [a, b, c] = await Promise.all([ours, theirs, "check"].map((w) => server.client("udp", { label: w === "check" ? w : label(w) })));
    await relayBetween(a, b, { family: 4, timeoutMs: 3000, nowMs: Date.now });
    await c.allocate({ family: 4, transport: "udp" });
    const address = { ip: "127.0.0.1", port: 9 };
    await a.permit(address);
    for (let i = 0; i < 100; i += 1) await a.sendTo(address, new Uint8Array(1000));
    await Promise.all([a, b, c].map((one) => one.close()));
    for (const deadline = Date.now() + 5000; (server.log().match(/ usage: realm/g) ?? []).length < 6 && Date.now() < deadline; ) await sleep(50);
    const totals = sum(server.log());
    assert.deepEqual(Object.keys(totals), [ours, theirs]);
    // 100 datagrams of 1000 bytes and their STUN headers, once; counting the peer side too would double it.
    assert.ok(totals[ours] > 100_000 && totals[ours] < 115_000, String(totals[ours]));
    assert.ok(totals[theirs] < 5_000, String(totals[theirs]));
  } finally {
    await server.stop();
  }
});
