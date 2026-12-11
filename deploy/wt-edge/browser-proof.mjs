/**
 * The edge from a real browser: Chromium, on the UI's own origin, opens WebTransport sessions to
 * `https://<slug>.wt.avarok.net[:port]/` and races them against the workspace's WebSocket the way
 * the agent does (plan 5.4: WebTransport first, the WebSocket after a head start or at once on
 * WebTransport's failure).
 *
 *   node browser-proof.mjs --slug <existing tenant> [--edge-ip <ip>] [--port <udp port>]
 *                          [--cert-hash <base64 sha-256>] [--expect-edge up|down]
 *
 * --edge-ip maps *.wt.avarok.net to that address in this browser only (before DNS exists, or for
 * an edge on loopback); --cert-hash pins a short-lived self-signed certificate
 * (serverCertificateHashes) instead of the WebPKI. With --expect-edge up it proves:
 *   1. a session to an existing workspace is ready (the edge dialled it and it took the socket),
 *      and a bidirectional stream carries bytes to it;
 *   2. a session to a workspace that does not exist is refused, and promptly (negative control: an
 *      edge that answered without dialling would pass 1 and fail here; a lost path fails the same
 *      way in the browser, but only after its handshake timeout, so a slow failure is not a refusal);
 *   3. the race picks WebTransport.
 * With --expect-edge down it proves the race falls back to the WebSocket, and how long it took.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const required = (name) => args[name] ?? (console.error(`--${name} is required`), process.exit(2));
const slug = required("slug");
const expect = required("expect-edge");
if (expect !== "up" && expect !== "down") throw new Error("--expect-edge is up or down");
const port = args.port ? `:${args.port}` : "";
const HEAD_START_MS = 2000; // the agent's webtransport_head_start (plan 5.4)

const launchArgs = args["edge-ip"] ? [`--host-resolver-rules=MAP *.wt.avarok.net ${args["edge-ip"]}`] : [];
const browser = await chromium.launch({ args: launchArgs });
const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` -- ${detail}` : ""}`);
};
try {
  const page = await (await browser.newContext({ bypassCSP: true })).newPage();
  await page.goto("https://work.avarok.net/", { waitUntil: "domcontentloaded" });
  const probe = (target) =>
    page.evaluate(
      async ({ target, hash, headStart }) => {
        const options = hash
          ? { serverCertificateHashes: [{ algorithm: "sha-256", value: Uint8Array.from(atob(hash), (c) => c.charCodeAt(0)) }] }
          : {};
        const t0 = performance.now();
        const ms = () => Math.round(performance.now() - t0);
        const session = async () => {
          const wt = new WebTransport(target.wt, options);
          await wt.ready;
          return wt;
        };
        if (target.kind === "session") {
          try {
            const wt = await session();
            const ready = ms();
            const stream = await wt.createBidirectionalStream();
            const writer = stream.writable.getWriter();
            await writer.write(new Uint8Array(64));
            const closed = await Promise.race([
              stream.readable.getReader().read().then((r) => (r.done ? "stream closed by the workspace" : `read ${r.value.byteLength} bytes`), (e) => `stream ended: ${e}`),
              new Promise((r) => setTimeout(() => r("open after 3 s"), 3000)),
            ]);
            wt.close();
            return { ok: true, ready, after: closed };
          } catch (e) {
            return { ok: false, ms: ms(), error: String(e?.message ?? e) };
          }
        }
        // The race (plan 5.4), as the agent runs it.
        return await new Promise((resolve) => {
          let settled = false;
          let wsStarted = false;
          const win = (route) => !settled && ((settled = true), resolve({ route, ms: ms() }));
          const startWs = () => {
            if (wsStarted) return;
            wsStarted = true;
            const ws = new WebSocket(target.ws);
            ws.onopen = () => (win("websocket"), ws.close());
            ws.onerror = () => !settled && ((settled = true), resolve({ route: "none", ms: ms() }));
          };
          setTimeout(startWs, headStart);
          session().then((wt) => (win("webtransport"), wt.close()), startWs);
        });
      },
      { target, hash: args["cert-hash"] ?? null, headStart: HEAD_START_MS },
    );

  // The edge refuses after one QUIC handshake and one upstream dial (about 0.5-1 s); Chromium gives
  // up on a path that drops packets only after 4 s or more.
  const REFUSED_WITHIN_MS = 3000;
  const wt = (s) => `https://${s}.wt.avarok.net${port}/`;
  const ws = (s) => `wss://${s}.work.avarok.net/`;
  if (expect === "up") {
    const real = await probe({ kind: "session", wt: wt(slug) });
    check(`a session to ${slug} is ready and carries bytes`, real.ok, JSON.stringify(real));
    const missing = `no-such-workspace-${Date.now()}`;
    const refused = await probe({ kind: "session", wt: wt(missing) });
    check("a session to a workspace that does not exist is refused", !refused.ok && refused.ms < REFUSED_WITHIN_MS, JSON.stringify(refused));
    const race = await probe({ kind: "race", wt: wt(slug), ws: ws(slug) });
    check("the race picks WebTransport", race.route === "webtransport", JSON.stringify(race));
  } else {
    const race = await probe({ kind: "race", wt: wt(slug), ws: ws(slug) });
    check("with the edge down, the race falls back to the WebSocket", race.route === "websocket", JSON.stringify(race));
  }
} finally {
  await browser.close();
}
process.exit(results.every(Boolean) ? 0 : 1);
