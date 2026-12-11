/** The outside checks against a real coturn: they pass a good relay, and fail one that is open. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { udpPeer } from "../probe/links-node.mjs";
import { certificateStep, closedSteps, pairStep, relaySteps, runSteps } from "../probe/pool-check.mjs";
import { startCoturn } from "./coturn.mjs";

const options = { timeoutMs: 3000, nowMs: () => performance.now() };
let server, peer;
before(async () => {
  server = await startCoturn();
  peer = await udpPeer({ family: 4, stun: server.stun(4), port: 0, timeoutMs: 3000 });
});
after(async () => {
  peer.close();
  await server.stop();
});
const open = (transport, family) => server.client(transport, { family });
const failures = (results) => results.filter((r) => r.error !== null).map((r) => `${r.name}: ${r.error}`);

test("every relay step passes a working server, and fails one that is gone", async () => {
  const steps = (openOne) => [...relaySteps({ open: openOne, peer, family: 4, options }), pairStep({ name: "pair", openA: openOne, openB: openOne, family: 4, options })];
  assert.deepEqual(failures(await runSteps(steps(open))), []);
  const gone = await startCoturn();
  await gone.stop();
  assert.equal(failures(await runSteps(steps((t) => gone.client(t, { timeoutMs: 600 })))).length, 4);
});

test("the closed steps refuse what coturn refuses by itself", async () => {
  // No relay address here: the listener's port is the firewall's to close, and loopback has none.
  const results = await runSteps(closedSteps({ open, family: 4, relays: [], ports: [], answersDirectly: async () => true }));
  // 127.0.0.1 is the harness's own exception (coturn.mjs), so exactly that step must notice it.
  assert.deepEqual(failures(results), ["no inside address is relayed to over IPv4: a permission for 127.0.0.1 was granted"]);
});

test("a relay whose own listener can be reached through it is reported; silence needs a working control", async () => {
  const { ip } = server.stun(4);
  const steps = closedSteps({ open, family: 4, relays: [ip], answersDirectly: async () => false, ports: [server.stun(4).port] });
  const said = failures(await runSteps(steps.slice(0, 2)));
  assert.deepEqual(said, ["control: a relay answers STUN asked directly over IPv4: 127.0.0.1 did not answer", `no service of a relay is reachable through this one over IPv4: 127.0.0.1:${server.stun(4).port} answered through the relay`]);
});

test("a certificate close to its end fails before it expires", async () => {
  const run = (days) => runSteps([certificateStep({ validTo: async () => new Date(Date.UTC(2027, 0, 1) + days * 86_400_000).toUTCString(), nowMs: () => Date.UTC(2027, 0, 1) })]);
  assert.deepEqual(failures(await run(60)), []);
  assert.match(failures(await run(21))[0], /21 days left: renewal is failing/);
  assert.match(failures(await runSteps([certificateStep({ validTo: async () => "no date", nowMs: Date.now })]))[0], /NaN days/);
});
