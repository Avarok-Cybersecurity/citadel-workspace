/** The Worker's own check and the credentials it mints (tenant-worker/control/turn), against a real coturn. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkServer } from "../../tenant-worker/control/turn/check.mjs";
import { poolIceServers } from "../../tenant-worker/control/turn/pool.mjs";
import { md5 } from "../probe/links-node.mjs";
import { TurnClient } from "../probe/turn-client.mjs";
import { SECRET, soon, startCoturn } from "./coturn.mjs";

let server;
before(async () => { server = await startCoturn(); });
after(() => server.stop());

// The check names production's ports and TLS; the harness has its own.
const turnLinks = { md5, open: ({ tls, timeoutMs }) => server.link(tls ? "tls" : "tcp", { timeoutMs }) };
const io = { nowMs: Date.now, turnLinks };

test("a working server passes, and the wrong secret or a stopped server does not", async () => {
  const good = await checkServer(io, { id: "turn1", host: "localhost", secret: SECRET });
  assert.deepEqual([good.ok, /^allocated in \d+ ms, relayed in \d+ ms$/.test(good.detail)], [true, true], good.detail);
  assert.deepEqual(await checkServer(io, { id: "turn1", host: "localhost", secret: "0".repeat(64) }), { ok: false, detail: "Allocate refused: 401" });
  const gone = await startCoturn();
  await gone.stop();
  const stopped = await checkServer({ ...io, turnLinks: { md5, open: () => gone.link("tcp", {}) } }, { id: "turn1", host: "localhost", secret: SECRET });
  assert.equal(stopped.ok, false);
});

test("a server takes the credentials a member is given", async () => {
  const entries = await poolIceServers([{ id: "turn1", host: "localhost", secret: SECRET }], { tenantId: "t", memberId: "Ünï cödé 名前", expiresAt: soon() });
  for (const [i, transport] of ["udp", "tcp", "tls"].entries()) {
    const { username, credential } = entries[i];
    const c = new TurnClient(await server.link(transport, {}), { credential: { username, credential }, md5, timeoutMs: 3000 });
    await c.allocate({ family: 4, transport: "udp" });
    await c.close();
  }
});
