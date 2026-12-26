/** The create against an account that lists what was made late: its id must still be noted, or the delete refuses it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteEnvironment } from "../delete.mjs";
import { D1, WORKER } from "../names.mjs";
import { createEnvironment, INPUTS, world } from "./create-world.mjs";

/** Has `kind`'s listing leave out what is ours for `times` answers after it was made. */
function late(w, path, ours, times) {
  const { request } = w.transport;
  let left = times;
  w.transport.request = async (r) => {
    const answer = await request(r);
    if (r.method !== "GET" || !r.path.includes(path) || !answer.json.result.some(ours) || left-- <= 0) return answer;
    return { status: 200, json: { success: true, result: answer.json.result.filter((x) => !ours(x)) } };
  };
}

test("what Cloudflare lists late is waited for, about a minute, and its id noted", async () => {
  const cases = [["/workers/scripts", (r) => r.id === WORKER, "worker"], ["/namespaces", (r) => r.script === WORKER, "namespace"]];
  for (const [path, ours, kind] of cases) {
    const w = world();
    let waited = 0;
    w.io.pause = async (s) => { waited += s; };
    late(w, path, ours, 11);
    await createEnvironment(w.io, INPUTS);
    assert.ok(w.rows.some((r) => r.payload.kind === kind && r.payload.state === "made" && r.payload.id), kind);
    assert.ok(waited >= 50 && waited <= 75, `${kind}: ${waited}`);
    assert.equal(await deleteEnvironment(w.io), "deleted", kind);
  }
});

test("a request that failed after it worked is found although listed late, so the delete can remove it", async () => {
  for (const [path, ours, breaks] of [["/workers/scripts", (r) => r.id === WORKER, "deploy"], ["/d1/database", (r) => r.name === D1, "d1"]]) {
    const w = world();
    late(w, path, ours, 5);
    const { request, run } = w.transport;
    if (breaks === "deploy") w.transport.run = async (a) => { await run(a); if (a[0] === "deploy") throw new Error("wrangler exited 1"); };
    else w.transport.request = async (r) => { const answer = await request(r); return r.method === "POST" && r.path.includes("/d1/") ? { status: 500, json: { success: false } } : answer; };
    await assert.rejects(createEnvironment(w.io, INPUTS), /exited 1|HTTP 500/, "the first failure is the one said");
    assert.equal(await deleteEnvironment(w.io), "deleted", breaks);
  }
});
