/**
 * A relay's WebTransport edge from a real browser: Chromium, on the UI's own origin, opens sessions
 * to `https://<relay>.wt.avarok.net[:port]/probe` and `/t/<slug>` the way a client does after its
 * WebSocket is up (owner, 2026-12-18: the WebSocket first, then WebTransport in the background;
 * nothing is raced).
 *
 *   node browser-proof.mjs --apex <host> --relay <id> --slug <existing tenant> [--edge-ip <ip>] [--port <udp port>]
 *                          [--cert-hash <base64 sha-256>] [--expect-edge up|down]
 *
 * --apex is the environment's apex host (deploy/contract/environments/<name>.json `apex`), so the
 * proof runs against production or staging alike. --edge-ip maps *.wt.avarok.net to that address in this browser only (before DNS exists, or for
 * an edge on loopback); --cert-hash pins a short-lived self-signed certificate
 * (serverCertificateHashes) instead of the WebPKI. With --expect-edge up it proves:
 *   1. the probe is ready and echoes a stream, and datagrams at the session's own maxDatagramSize
 *      round-trip >= 95%, paced 10 ms apart after a 1 s settle: on a home Wi-Fi path, a run of
 *      echoes was lost 300-460 ms in, while the edge was probing its path MTU (the edge had sent
 *      them all), and none after 1 s (deploy/turn/README.md "Datagrams"); 1400-byte datagrams,
 *      which never fit Chromium's ~1350-byte QUIC packets, must come back < 95%: the negative
 *      control that the counter sees loss at all;
 *   2. a session to an existing workspace is ready (the edge dialled it and it took the socket),
 *      and a bidirectional stream carries bytes to it;
 *   3. a session to a workspace that does not exist is refused, and promptly (negative control: an
 *      edge that answered without dialling would pass 2 and fail here; a lost path fails the same
 *      way in the browser, but only after its handshake timeout, so a slow failure is not a refusal);
 *   4. another relay's name is refused by this one (it serves its own name only).
 * With --expect-edge down it proves the probe fails and the workspace's WebSocket still opens: the
 * floor every client stays on.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const required = (name) => args[name] ?? (console.error(`--${name} is required`), process.exit(2));
const apex = required("apex");
const relay = required("relay");
const slug = required("slug");
const expect = required("expect-edge");
if (expect !== "up" && expect !== "down") throw new Error("--expect-edge is up or down");
const port = args.port ? `:${args.port}` : "";

const launchArgs = args["edge-ip"] ? [`--host-resolver-rules=MAP *.wt.avarok.net ${args["edge-ip"]}`] : [];
const browser = await chromium.launch({ args: launchArgs });
const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` -- ${detail}` : ""}`);
};
try {
  const page = await (await browser.newContext({ bypassCSP: true })).newPage();
  await page.goto(`https://${apex}/`, { waitUntil: "domcontentloaded" });
  const attempt = (target) =>
    page.evaluate(
      async ({ target, hash }) => {
        const options = hash
          ? { serverCertificateHashes: [{ algorithm: "sha-256", value: Uint8Array.from(atob(hash), (c) => c.charCodeAt(0)) }] }
          : {};
        const t0 = performance.now();
        const ms = () => Math.round(performance.now() - t0);
        const within = (promise, limit, label) => Promise.race([promise, new Promise((r) => setTimeout(() => r(label), limit))]);
        if (target.kind === "websocket") {
          return await new Promise((resolve) => {
            const ws = new WebSocket(target.url);
            ws.onopen = () => (resolve({ ok: true, ms: ms() }), ws.close());
            ws.onerror = () => resolve({ ok: false, ms: ms() });
          });
        }
        try {
          const wt = new WebTransport(target.url, options);
          await wt.ready;
          const ready = ms();
          const out = { ok: true, ready };
          if (target.kind === "probe") {
            // One reader for the whole session, echoes counted by sequence number: a per-send read
            // with a timeout leaves the timed-out read pending to swallow the next echo.
            const echoed = new Set();
            const reader = wt.datagrams.readable.getReader();
            void (async () => {
              for (let r = await reader.read(); !r.done; r = await reader.read()) echoed.add(new DataView(r.value.buffer, r.value.byteOffset).getUint32(0));
            })().catch(() => {});
            const writer = wt.datagrams.writable.getWriter();
            const sleep = (t) => new Promise((r) => setTimeout(r, t));
            await sleep(1000);
            let seq = 0;
            const share = async (size) => {
              const first = seq;
              for (let i = 0; i < 100; i += 1, seq += 1) {
                const datagram = new Uint8Array(size);
                new DataView(datagram.buffer).setUint32(0, seq);
                await writer.write(datagram);
                await sleep(10);
              }
              await sleep(1000);
              let back = 0;
              for (let s = first; s < seq; s += 1) back += echoed.has(s) ? 1 : 0;
              return back / 100;
            };
            const max = wt.datagrams.maxDatagramSize;
            const [fits, tooLarge] = [await share(max), await share(1400)];
            Object.assign(out, { max_datagram_size: max, [`datagrams_${max}`]: fits, datagrams_1400: tooLarge });
            out.ok &&= fits >= 0.95 && tooLarge < 0.95;
          }
          const stream = await wt.createBidirectionalStream();
          const sent = performance.now();
          await stream.writable.getWriter().write(new Uint8Array(64));
          out.after = await within(
            stream.readable.getReader().read().then((r) => (r.done ? "stream closed" : `read ${r.value.byteLength} bytes in ${Math.round(performance.now() - sent)} ms`), (e) => `stream ended: ${e}`),
            3000,
            "open after 3 s",
          );
          wt.close();
          return out;
        } catch (e) {
          return { ok: false, ms: ms(), error: String(e?.message ?? e) };
        }
      },
      { target, hash: args["cert-hash"] ?? null },
    );

  // The edge refuses after one QUIC handshake and one upstream dial (about 0.5-1 s); Chromium gives
  // up on a path that drops packets only after 4 s or more.
  const REFUSED_WITHIN_MS = 3000;
  const at = (host, path) => `https://${host}.wt.avarok.net${port}${path}`;
  const ws = `wss://${slug}.${apex}/`;
  if (expect === "up") {
    const probe = await attempt({ kind: "probe", url: at(relay, "/probe") });
    check(`${relay}'s probe echoes datagrams that fit, loses ones that cannot, and echoes a stream`, probe.ok, JSON.stringify(probe));
    const real = await attempt({ kind: "session", url: at(relay, `/t/${slug}`) });
    check(`a session to ${slug} through ${relay} is ready and carries bytes`, real.ok, JSON.stringify(real));
    const missing = await attempt({ kind: "session", url: at(relay, `/t/no-such-workspace-${Date.now()}`) });
    check("a session to a workspace that does not exist is refused", !missing.ok && missing.ms < REFUSED_WITHIN_MS, JSON.stringify(missing));
    const other = await attempt({ kind: "session", url: at(`not-${relay}`, `/t/${slug}`) });
    check("another relay's name is refused", !other.ok, JSON.stringify(other));
  } else {
    const probe = await attempt({ kind: "probe", url: at(relay, "/probe") });
    check("with the edge down, the probe fails", !probe.ok, JSON.stringify(probe));
    const floor = await attempt({ kind: "websocket", url: ws });
    check("and the workspace's WebSocket still opens", floor.ok, JSON.stringify(floor));
  }
} finally {
  await browser.close();
}
process.exit(results.every(Boolean) ? 0 : 1);
