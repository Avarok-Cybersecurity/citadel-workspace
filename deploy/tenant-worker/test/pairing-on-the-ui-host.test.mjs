/**
 * The pairing drop box at the address the page really calls. The UI is served from PUBLIC_ORIGIN
 * (the control host) and nowhere else, and its pairing screens use their own origin
 * (citadel-workspaces components/devices/browser-pairing-ports.ts, held by its own test). So this
 * drives the page's own drop-box client (lib/device-pairing/drop-box.ts) at that origin through the
 * Worker's routing with wrangler.toml's own vars, as two devices that name no workspace.
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { httpDropBox } from "../../../citadel-workspaces/src/lib/device-pairing/drop-box.ts";
import { freeTenant, freshSlug, production, productionEnv } from "./helpers.mjs";
import { bytesOf, randomBytes, randomDigest } from "./pairing-helpers.mjs";

const UI_ORIGIN = production().vars.PUBLIC_ORIGIN;
const prod = productionEnv();

/** A browser's same-origin fetch: it names its Origin on a PUT and not on a GET. */
const browserFetch = (address) => (url, init) => {
  const { method, headers, body } = init;
  return dispatch(new Request(url, {
    method, body,
    headers: { ...headers, "cf-connecting-ip": address, "sec-fetch-site": "same-origin", ...(method === "GET" ? {} : { origin: UI_ORIGIN }) },
  }), prod);
};
const device = (address) => httpDropBox(UI_ORIGIN, browserFetch(address));
const ask = (path, init) => dispatch(new Request(`${UI_ORIGIN}${path}`, init), prod);

describe("two devices on the site the UI is served from", () => {
  it("is the site: the page is served there", async () => {
    const page = await ask("/", { headers: { "sec-fetch-mode": "navigate", accept: "text/html" } });
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
  });

  it("pass offer, hello, grant and the handover's proof through the page's own client", async () => {
    const digest = randomDigest();
    const joining = device("198.51.100.4");
    const approving = device("203.0.113.7");
    expect(await joining.take(digest, "hello")).toBeNull();
    for (const [from, to, slot, size] of [[joining, approving, "offer", 3500], [approving, joining, "hello", 1700], [approving, joining, "grant", 6000], [joining, approving, "done", 3309]]) {
      const body = randomBytes(size);
      await from.put(digest, slot, body);
      expect(await to.take(digest, slot), slot).toEqual(body);
      expect(await to.take(digest, slot), slot).toBeNull();
      await expect(from.put(digest, slot, body)).rejects.toMatchObject({ problem: "already-written" });
    }
  });

  it("is answered in JSON or bytes whatever is asked under /pair/, never with the page", async () => {
    const digest = randomDigest();
    for (const [method, path, status] of [
      ["GET", `/pair/v1/${digest}/offer`, 404], ["GET", "/pair/", 404], ["GET", "/pair/v2/x/y", 404], ["GET", `/pair/v1/${digest}/offer/more`, 404],
      ["GET", "/pair/v1/nothex/offer", 400], ["GET", `/pair/v1/${digest}/keys`, 400],
      ["HEAD", `/pair/v1/${digest}/offer`, 405], ["DELETE", `/pair/v1/${digest}/offer`, 405], ["POST", "/pair/", 405], ["PATCH", "/pair/anything", 405],
    ]) {
      const r = await ask(path, { method });
      expect(r.status, `${method} ${path}`).toBe(status);
      expect(r.headers.get("content-type"), `${method} ${path}`).toMatch(/^application\/json/);
    }
  });

  it("answers a browser on the UI's own origin only", async () => {
    const digest = randomDigest();
    const put = (origin) => ask(`/pair/v1/${digest}/offer`, { method: "PUT", body: randomBytes(8), headers: { origin } });
    for (const origin of ["https://evil.example", "null", `https://${freshSlug("o")}.work.avarok.net`]) {
      expect((await put(origin)).status, origin).toBe(403);
    }
    expect((await put(UI_ORIGIN)).status).toBe(201);
    expect(await bytesOf(await ask(`/pair/v1/${digest}/offer`))).toHaveLength(8);
  });

  it("also answers a workspace's own host exactly: pq-oauth's pop-up pairs through this box", async () => {
    const { slug } = await freeTenant("pp");
    const host = `${slug}.${production().vars.CONTROL_HOST}`;
    const put = (origin) => ask(`/pair/v1/${randomDigest()}/offer`, { method: "PUT", body: randomBytes(8), headers: { origin } });
    const ok = await put(`https://${host}`);
    expect(ok.status).toBe(201);
    expect(ok.headers.get("access-control-allow-origin")).toBe(`https://${host}`);
    for (const origin of [`http://${host}`, `https://${host}/x`, `https://${host}:8443`, `https://x.${host}`]) {
      expect((await put(origin)).status, origin).toBe(403);
    }
  });
});
