/**
 * The page may reach the relays' WebTransport edges (connect-src https://*.wt.avarok.net) only
 * while WT_ROUTES is on: the policy the Worker serves, under the production configuration otherwise.
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { contentSecurityPolicy } from "../control/ui.mjs";
import { productionEnv } from "./helpers.mjs";

const AGENT = "https://127.0.0.1:12345";
const BRIDGE = "wss://local.avarok.net:12345";
const UI_SITE = productionEnv().PUBLIC_ORIGIN;
const EDGES = "https://*.wt.avarok.net";
const connect = (csp) => csp.split("; ").find((d) => d.startsWith("connect-src ")).split(" ").slice(1);
const served = async (env) => (await dispatch(new Request("https://work.avarok.net/"), env)).headers.get("content-security-policy");

describe("the edges in the CSP", () => {
  it("are named when given, and not when not; the caller must say which", () => {
    expect(connect(contentSecurityPolicy(AGENT, BRIDGE, UI_SITE, "work.avarok.net", EDGES))).toContain(EDGES);
    expect(connect(contentSecurityPolicy(AGENT, BRIDGE, UI_SITE, "work.avarok.net", ""))).not.toContain(EDGES);
    expect(() => contentSecurityPolicy(AGENT, BRIDGE, UI_SITE, "work.avarok.net")).toThrow(/wtEdges/);
  });

  it("are served under production's own setting (on), and left out while WT_ROUTES is off", async () => {
    expect(await served(productionEnv())).toBe(contentSecurityPolicy(AGENT, BRIDGE, UI_SITE, "work.avarok.net", EDGES));
    expect(await served(productionEnv({ WT_ROUTES: "off" }))).toBe(contentSecurityPolicy(AGENT, BRIDGE, UI_SITE, "work.avarok.net", ""));
    expect(await served(productionEnv({ WT_ROUTES: "off" }))).not.toContain(".wt.avarok.net");
  });
});
