/**
 * Whose published page is shown, and whether it may be: a suspended workspace's stops answering at
 * both its addresses and comes back; one whose workspace is gone goes with it; and a workspace that
 * takes the name afterwards never shows, reads or removes what another left there.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../control/http.mjs";
import { ioFor } from "../control/dispatch.mjs";
import { settlePublishedSites } from "../control/publishing/standing.mjs";
import { PAGE, onP, onW, placement, workspace } from "./publishing-helpers.mjs";
import { createBody, deliver, item, ORIGIN, outbound, post, subscriptionEvent, tenantRow } from "./helpers.mjs";

const run = (sql, ...values) => env.CONTROL_DB.prepare(sql).bind(...values).run();
const setStatus = (slug, status) => run("UPDATE tenants SET status = ? WHERE slug = ?", status, slug);
const rowsOf = async (table, tenantId) => (await env.CONTROL_DB.prepare(`SELECT * FROM ${table} WHERE tenant_id = ?`).bind(tenantId).all()).results;
const settle = (intake = env.PUBLISHED) => settlePublishedSites({ ...ioFor(env), publishIntake: intake }, config(env));
const statuses = async (slug) => [(await onW(slug, "/")).status, (await onP(slug, "/")).status, (await onP(slug, "/site.css")).status];
const UP = [200, 200, 200];
const GONE = [426, 404, 404];
const down = { ...env.PUBLISHED, setAnswering: async () => { throw new Error("unreachable"); }, forget: async () => { throw new Error("unreachable"); } };

/** Its subscription becomes `status`, as Stripe says it. */
async function subscription(slug, status, created) {
  outbound();
  const event = subscriptionEvent("customer.subscription.updated", await tenantRow(slug), {
    id: `evt_${crypto.randomUUID()}`, created, status, items: [item("citadel-team-month", 3)],
  });
  expect((await deliver(event)).status).toBe(200);
}

describe("a suspended workspace's page", () => {
  it("stops at both addresses with the suspension, and is back with its end", async () => {
    const { slug, put } = await workspace("susp");
    await put();
    expect(await statuses(slug)).toEqual(UP);
    const now = Math.floor(Date.now() / 1000);
    await subscription(slug, "paused", now);
    expect((await tenantRow(slug)).status).toBe("suspended");
    expect(await statuses(slug)).toEqual(GONE);
    const etag = '"r1-0"';
    expect((await onP(slug, "/", { headers: { "if-none-match": etag } })).status).toBe(404);
    await subscription(slug, "active", now + 1);
    expect(await statuses(slug)).toEqual(UP);
    expect(await (await onP(slug, "/")).text()).toBe(PAGE);
  });

  it("cannot be put up, and the one that was up is still the one that comes back", async () => {
    const { slug, put, host } = await workspace("susp-put");
    await put();
    await setStatus(slug, "suspended");
    await settle();
    await expect(put({ release_id: "r2" })).rejects.toThrow(/not active/);
    expect(await statuses(slug)).toEqual(GONE);
    // Taken down while suspended, published again afterwards: it is shown.
    await host.publishRemove("/");
    await setStatus(slug, "active");
    await settle();
    expect(await statuses(slug)).toEqual(GONE);
    await put({ release_id: "r3" });
    expect(await statuses(slug)).toEqual(UP);
  });

  it("is held back at the next run when the pages' Worker did not answer, whatever the others do", async () => {
    const [a, b] = [await workspace("late-a"), await workspace("late-b")];
    for (const each of [a, b]) {
      await each.put();
      await setStatus(each.slug, "suspended");
    }
    await settle({ setAnswering: (slug, ...rest) => (slug === a.slug ? down.setAnswering() : env.PUBLISHED.setAnswering(slug, ...rest)), forget: down.forget });
    expect([(await statuses(a.slug))[1], (await statuses(b.slug))[1]]).toEqual([200, 404]);
    await settle();
    expect(await statuses(a.slug)).toEqual(GONE);
  });
});

describe("a deleted workspace's page", () => {
  const drop = (slug) => run("DELETE FROM tenants WHERE slug = ?", slug);

  it("goes from both addresses, with its files, its title row and the note of where it was", async () => {
    const { slug, tenantId, put, host } = await workspace("gone");
    await put();
    await drop(slug);
    await settle(down);
    expect((await rowsOf("published_sites", tenantId)).length, "forgotten before it was gone").toBe(1);
    await settle();
    expect(await statuses(slug)).toEqual(GONE);
    expect(await env.PUBLISHED.live(slug, tenantId, "/")).toBeNull();
    expect([await rowsOf("published_pages", tenantId), await rowsOf("published_sites", tenantId)]).toEqual([[], []]);
    await expect(host.publishPlace("/", JSON.stringify(placement()))).rejects.toThrow(/not active/);
  });

  it("is nothing to the workspace that takes its name: not shown, not readable, not removable", async () => {
    const old = await workspace("name");
    await old.put({ title: "THE-OLD-TITLE", answers: [{ address: "/", file: 0 }, { address: "/old.css", file: 1 }] });
    // One of a deeper space too, at an address the next workspace publishes nothing at.
    await env.PUBLISHED.place(old.slug, old.tenantId, "/engineering/", placement({ answers: [{ address: "/engineering/", file: 0 }] }));
    await drop(old.slug);
    // The next one, with the same name, before anything was settled.
    const next = await workspace("name", old.slug);
    expect(next.tenantId).not.toBe(old.tenantId);
    expect((await onW(next.slug, "/")).status).toBe(426);
    expect(await next.host.publishedRelease("/")).toEqual({ release: null });
    await next.put({ release_id: "n1", title: "New", files: [{ media_type: "text/html; charset=utf-8", text: "new" }], answers: [{ address: "/", file: 0 }] });
    expect(await (await onP(next.slug, "/")).text()).toBe("new");
    for (const path of ["/old.css", "/engineering/"]) expect((await onP(next.slug, path)).status, path).toBe(404);
    expect(await (await onW(next.slug, "/")).text()).not.toContain("THE-OLD-TITLE");
    // What is still asked in the old one's name touches the new one's page in no way.
    await env.PUBLISHED.remove(old.slug, old.tenantId, "/");
    await env.PUBLISHED.setAnswering(old.slug, old.tenantId, false);
    await settle();
    expect(await rowsOf("published_pages", old.tenantId)).toEqual([]);
    expect(await (await onP(next.slug, "/")).text()).toBe("new");
    expect((await onW(next.slug, "/")).status).toBe(200);
  });

  it("a name whose workspace server has run is given to nobody else", async () => {
    const { slug } = await workspace("kept");
    const socket = await onW(slug, "/", { headers: { upgrade: "websocket", origin: ORIGIN } });
    expect(socket.status).toBe(101);
    socket.webSocket.accept();
    socket.webSocket.close();
    await drop(slug);
    outbound();
    expect((await post("/api/tenants", createBody(slug))).status).toBeGreaterThanOrEqual(400);
    expect(await tenantRow(slug)).toBeNull();
  });
});
