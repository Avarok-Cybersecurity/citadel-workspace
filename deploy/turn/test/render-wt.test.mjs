/** A relay with the WebTransport edge: what it adds, and that a relay without it is unchanged. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import dgram from "node:dgram";
import { test } from "node:test";
import { readInventory, render } from "../render.mjs";
import { wtHost } from "../wt-host.mjs";
import { inventory, startCoturn } from "./coturn.mjs";

const withWt = (on = true) => {
  const i = inventory();
  for (const s of i.servers) s.webtransport = on;
  return i;
};
const FIXTURE = new URL("./fixtures/turn1-render/", import.meta.url);

test("a relay without the edge renders byte for byte what it rendered before the edge existed", () => {
  const files = render(withWt(false), "turn1");
  const before = readdirSync(FIXTURE).sort();
  assert.deepEqual(Object.keys(files).sort(), before);
  for (const name of before) assert.equal(files[name], readFileSync(new URL(name, FIXTURE), "utf8"), name);
});

test("UDP 443 is opened only on a relay with the edge", () => {
  const [on, off] = [render(withWt(true), "turn1"), render(withWt(false), "turn1")];
  const input = (f) => f["nftables.conf"].slice(f["nftables.conf"].indexOf("chain input"), f["nftables.conf"].indexOf("chain forward"));
  assert.match(input(on), /^ {4}udp dport 443 accept$/m);
  assert.doesNotMatch(input(off), /udp dport 443/);
  assert.equal(on["turnserver.conf"], off["turnserver.conf"], "coturn is configured the same either way");
  // Relayed media stays untracked; the edge's QUIC is not in the raw chains.
  assert.doesNotMatch(on["nftables.conf"].match(/chain untracked_in[^\n]*/)[0], /\b443\b/);
});

test("the edge answers at its own name, set in one place", () => {
  const i = withWt(true);
  const files = render(i, "turn2");
  assert.equal(wtHost(i, "turn2"), "turn2.wt.avarok.net");
  assert.match(files["wt-edge.env"], /^EDGE_HOST=turn2\.wt\.avarok\.net$/m);
  assert.match(files["wt-edge.env"], /^EDGE_ID=turn2$/m);
  assert.match(files["wt-ops.env"], /^WT_CERT_URL=https:\/\/raw\.githubusercontent\.com\/.*\/deploy\/turn\/wt-certs\/turn2\.crt\.pem$/m);
  assert.doesNotMatch(files["wt-edge.env"], /SECRET=/, "the secret is a credential, never in the environment file");
});

test("every setting the edge requires is given, and only those", () => {
  const files = render(withWt(true), "turn1");
  const source = readdirSync(new URL("../../wt-edge/src/", import.meta.url))
    .map((f) => readFileSync(new URL(`../../wt-edge/src/${f}`, import.meta.url), "utf8"))
    .join("\n");
  const required = new Set([...source.matchAll(/get\("(EDGE_[A-Z_]+)"\)|count\("(EDGE_[A-Z_]+)"\)|seconds\("(EDGE_[A-Z_]+)"\)/g)].map((m) => m[1] ?? m[2] ?? m[3]));
  const given = new Set([
    ...[...files["wt-edge.env"].matchAll(/^(EDGE_[A-Z_]+)=/gm)].map((m) => m[1]),
    ...[...files["wt-edge.service"].matchAll(/^Environment=(EDGE_[A-Z_]+)=/gm)].map((m) => m[1]),
  ]);
  assert.ok(required.size > 5, "the edge's settings were found");
  assert.deepEqual([...given].sort(), [...required].sort());
});

test("the edge's inventory fields are refused when they could misroute it", () => {
  for (const [change, why] of [
    [(i) => (i.wt_domain = "wt avarok.net"), /wt_domain/],
    [(i) => (i.wt_upstream = "https://{org}.work.avarok.net/"), /wt_upstream/],
    [(i) => (i.wt_upstream = "wss://work.avarok.net/{org}/"), /wt_upstream/],
    [(i) => (i.wt_upstream = "wss://{org}.{org}.avarok.net/"), /wt_upstream/],
    [(i) => (i.wt_status_url = "http://work.avarok.net/api/wt-edge-status"), /wt_status_url/],
    [(i) => (i.wt_pair_usage_url = "http://work.avarok.net/api/wt-pair-usage"), /wt_pair_usage_url/],
    [(i) => delete i.wt_pair_usage_url, /wt_pair_usage_url/],
    [(i) => (i.servers[0].webtransport = "yes"), /webtransport is true or false/],
    [(i) => delete i.servers[1].webtransport, /webtransport is true or false/],
  ]) {
    const i = withWt(true);
    change(i);
    assert.throws(() => readInventory(i), why);
  }
});

const udpFree = (port) =>
  new Promise((ok) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", () => ok(false));
    socket.bind(port, "127.0.0.1", () => socket.close(() => ok(true)));
  });

/**
 * coturn 4.18 and later start no DTLS listener unless told `dtls`; before, it took UDP on its TLS
 * port (443), which is the edge's. The pinned version's own configuration must leave it free.
 */
test("the relay's coturn leaves UDP on its TLS port to the edge", async () => {
  for (const [extra, free] of [[[], true], [["dtls"], false]]) {
    const coturn = await startCoturn({ webtransport: true, extra });
    try {
      assert.equal(await udpFree(coturn.ports.tls), free, JSON.stringify(extra));
    } finally {
      await coturn.stop();
    }
  }
});

test("the previous secret is the edge's one optional setting, given only by its drop-in", () => {
  const files = render(withWt(true), "turn1");
  const source = readdirSync(new URL("../../wt-edge/src/", import.meta.url))
    .map((f) => readFileSync(new URL(`../../wt-edge/src/${f}`, import.meta.url), "utf8"))
    .join("\n");
  const optional = [...source.matchAll(/\bvar\("(EDGE_[A-Z_]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual(optional, ["EDGE_PREVIOUS_SECRET_FILE"]);
  const dropIn = files["wt-edge-previous-secret.conf"];
  assert.match(dropIn, /^\[Service\]$/m);
  assert.match(dropIn, /^LoadCredential=edge-secret-previous:\/etc\/wt-edge\/secret\.previous$/m);
  assert.match(dropIn, /^Environment=EDGE_PREVIOUS_SECRET_FILE=%d\/edge-secret-previous$/m);
  assert.doesNotMatch(files["wt-edge.service"], /PREVIOUS|previous/, "the unit itself never names it: absent is the usual case");
  assert.equal(render(withWt(false), "turn1")["wt-edge-previous-secret.conf"], undefined);
});

test("the relay is told where to post its pairs' usage", () => {
  assert.match(render(withWt(true), "turn1")["wt-ops.env"], /^WT_PAIR_USAGE_URL=https:\/\/work\.avarok\.net\/api\/wt-pair-usage$/m);
});
