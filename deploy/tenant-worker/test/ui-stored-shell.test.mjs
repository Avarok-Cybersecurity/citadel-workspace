/**
 * The copy of "/" the service worker precaches and serves for every route. Workbox looks that copy
 * up with the incoming navigation's own headers, and the Cache API honours a stored Vary: a copy
 * stored with `Vary: Accept` (no Accept on the stored request, text/html on every navigation) never
 * matched, so each visit to "/" went to the network -- an offline launch failed, and an aborted one
 * logged "TypeError: Failed to fetch" from PrecacheStrategy. The page shown at "/" keeps its
 * landing headers (ui.test.mjs); only the stored copy goes without.
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { productionEnv } from "./helpers.mjs";

const at = (path, init) => dispatch(new Request(`https://work.avarok.net${path}`, init), productionEnv());

describe("the copy of / the service worker stores", () => {
  // Workbox's install fetch is a same-origin fetch; a page's own fetch() of "/" is cors or same-origin.
  for (const mode of ["same-origin", "cors", "no-cors"]) {
    for (const accept of [undefined, "*/*", "text/markdown"]) {
      it(`is the shell, keyed on nothing but its URL (Sec-Fetch-Mode ${mode}, Accept ${accept ?? "absent"})`, async () => {
        const headers = { "sec-fetch-mode": mode, ...(accept === undefined ? {} : { accept }) };
        const r = await at("/", { headers });
        expect(r.status).toBe(200);
        expect(r.headers.get("content-type")).toMatch(/^text\/html/);
        expect(r.headers.get("vary")).toBeNull();
        expect(r.headers.get("link")).toBeNull();
        expect(r.headers.get("content-signal")).toBeNull();
        expect(await r.text()).toContain('name="citadel-control-plane"');
      });
    }
  }

  it("leaves the page a person navigates to at / keyed on Accept", async () => {
    const r = await at("/", { headers: { "sec-fetch-mode": "navigate", accept: "text/html" } });
    expect(r.headers.get("vary")).toBe("Accept");
    expect(r.headers.get("link")).toContain('rel="canonical"');
  });
});
