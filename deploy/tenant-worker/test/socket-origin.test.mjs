/**
 * Which pages may open a workspace's socket. A browser names the page that opens a WebSocket in
 * `Origin`, so a page on any other site (or a sandboxed page, whose origin is `null`) could drive a
 * workspace session with credentials it had phished. The object accepts a browser's upgrade only
 * from the UI's own origins -- ALLOWED_ORIGINS, the list the control API already trusts -- and a
 * native client's, which names no origin at all.
 */
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config, socketOriginRefused } from "../control/http.mjs";
import { freeTenant, openSocket } from "./helpers.mjs";

const CFG = config(env);
const UI_ORIGIN = CFG.allowedOrigins[0];

describe("a socket's Origin", () => {
  it("is refused when a browser names a page that is not the UI's", async () => {
    const { slug } = await freeTenant("so");
    for (const origin of ["https://evil.example", `https://other-${slug}.${CFG.controlHost}`, "null"]) {
      const { ws, refused } = await openSocket(slug, origin);
      expect(ws, origin).toBeUndefined();
      expect(refused.status, origin).toBe(403);
      expect((await refused.json()).error, origin).toBe("cross-origin");
    }
  });

  it("is accepted from the UI's own origin", async () => {
    const { slug } = await freeTenant("so");
    const { ws, refused } = await openSocket(slug, UI_ORIGIN);
    expect(refused).toBeUndefined();
    ws.close();
  });

  // The consent pop-up is served on the workspace's own host (ui.mjs), and its in-page agent
  // dials this socket from there. Control: drop the own-host line in socketOriginRefused → 403.
  it("is accepted from the workspace's own host, where the consent pop-up is served", async () => {
    const { slug } = await freeTenant("so");
    const host = `https://${slug}.${CFG.controlHost}`;
    const r = await SELF.fetch(`${host}/`, { headers: { upgrade: "websocket", origin: host } });
    expect(r.status).toBe(101);
    r.webSocket.accept();
    r.webSocket.close();
  });

  it("is not required: a native client names none and is accepted", async () => {
    const { slug } = await freeTenant("so");
    const { ws, refused } = await openSocket(slug);
    expect(refused).toBeUndefined();
    ws.close();
  });
});

describe("socketOriginRefused", () => {
  const cfg = { allowedOrigins: ["https://ui.example"] };
  const upgrade = (origin) => new Request("https://t.example/", { headers: origin === null ? { upgrade: "websocket" } : { upgrade: "websocket", origin } });

  it("passes no Origin and an allowlisted one, and refuses every other, exactly", () => {
    expect(socketOriginRefused(upgrade(null), cfg)).toBeNull();
    expect(socketOriginRefused(upgrade("https://ui.example"), cfg)).toBeNull();
    expect(socketOriginRefused(upgrade("https://t.example"), cfg)).toBeNull();
    for (const origin of ["null", "", "https://ui.example.evil", "http://ui.example", "https://UI.example/", "https://evil.example", "http://t.example", "https://t.example.evil", "https://x.t.example"]) {
      expect(socketOriginRefused(upgrade(origin), cfg)?.status, origin).toBe(403);
    }
  });
});
