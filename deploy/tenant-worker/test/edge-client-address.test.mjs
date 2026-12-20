/**
 * The client address behind the WebTransport edges on our relays (plan R6, D2). An edge reaches a
 * workspace's socket from its own address, so it names the client in a header; the workspace
 * believes that header only with the edge's own id and that relay's secret, or a client (or another
 * relay) could pick any address it liked for the limits keyed by address.
 */
import { describe, expect, it } from "vitest";
import { clientAddress, EDGE_CLIENT_ADDRESS_HEADER, EDGE_ID_HEADER, EDGE_SECRET_HEADER, edgeSecrets } from "../control/wt/edge-address.mjs";
import { freeTenant, openSocket } from "./helpers.mjs";

const S1 = "a5".repeat(32);
const S2 = "b6".repeat(32);
const SECRETS = new Map([["turn1", S1], ["turn2", S2]]);
const CLIENT = "198.51.100.7";
const DIRECT = "203.0.113.9";
const request = (headers) => new Request("https://t.example/", { headers: { "cf-connecting-ip": DIRECT, ...headers } });
const vouched = (id = "turn1", secret = S1, ip = CLIENT) => ({ [EDGE_ID_HEADER]: id, [EDGE_CLIENT_ADDRESS_HEADER]: ip, [EDGE_SECRET_HEADER]: secret });

describe("clientAddress", () => {
  it("is Cloudflare's address when no edge speaks", () => {
    expect(clientAddress(request({}), SECRETS)).toEqual({ ip: DIRECT });
  });

  it("is the edge's claim when it carries that edge's own id and secret", () => {
    expect(clientAddress(request(vouched()), SECRETS)).toEqual({ ip: CLIENT });
    expect(clientAddress(request(vouched("turn2", S2, "2001:db8::7")), SECRETS)).toEqual({ ip: "2001:db8::7" });
  });

  it("refuses a claim of the wrong id, another relay's secret, no secret, or no address", () => {
    const wrong = S1.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
    for (const headers of [
      vouched("turn3"),
      vouched("turn1", S2),
      vouched("turn2", S1),
      { [EDGE_ID_HEADER]: "turn1", [EDGE_CLIENT_ADDRESS_HEADER]: CLIENT },
      { [EDGE_CLIENT_ADDRESS_HEADER]: CLIENT, [EDGE_SECRET_HEADER]: S1 },
      vouched("turn1", wrong),
      vouched("turn1", S1.slice(1)),
      vouched("turn1", ""),
      vouched("turn1", S1, "not an address"),
      { [EDGE_ID_HEADER]: "turn1", [EDGE_SECRET_HEADER]: S1 },
    ]) {
      expect(clientAddress(request(headers), SECRETS).refusal?.status, JSON.stringify(headers)).toBe(403);
    }
  });

  it("believes no claim, and refuses none, where no edge's secret is configured", () => {
    expect(clientAddress(request(vouched()), new Map())).toEqual({ ip: DIRECT });
    expect(clientAddress(request({ [EDGE_CLIENT_ADDRESS_HEADER]: CLIENT }), new Map())).toEqual({ ip: DIRECT });
  });
});

describe("edgeSecrets", () => {
  const servers = [
    { id: "turn1", webtransport: true },
    { id: "turn2", webtransport: false },
    { id: "turn3", webtransport: true },
  ];

  it("holds the secret of each relay that runs the edge and has one", () => {
    const env = { WT_EDGE_SECRET_TURN1: S1, WT_EDGE_SECRET_TURN2: S2 };
    expect([...edgeSecrets(env, servers)]).toEqual([["turn1", S1]]);
  });

  it("leaves out an edge relay without a secret, and refuses a malformed one", () => {
    expect(edgeSecrets({}, servers).size).toBe(0);
    expect(() => edgeSecrets({ WT_EDGE_SECRET_TURN3: "short" }, servers)).toThrow(/WT_EDGE_SECRET_TURN3/);
    expect(() => edgeSecrets({ WT_EDGE_SECRET_TURN1: S1.toUpperCase() }, servers)).toThrow(/lowercase/);
  });

  it("refuses an inventory server that does not say whether it runs the edge", () => {
    expect(() => edgeSecrets({}, [{ id: "turn1" }])).toThrow(/webtransport/);
  });
});

describe("a workspace's socket behind the edge", () => {
  it("is accepted with no edge configured, the claim ignored rather than refused", async () => {
    const { slug } = await freeTenant("edge");
    const { ws, refused } = await openSocket(slug, null, vouched("turn1", S2));
    expect(refused).toBeUndefined();
    ws.close();
  });
});
