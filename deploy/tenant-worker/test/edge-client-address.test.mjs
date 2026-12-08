/**
 * The client address behind the WebTransport edge (plan R6, D2). The edge reaches a workspace's
 * socket from its own address, so it names the client in a header; the workspace believes that
 * header only with the edge's shared secret, or a client could pick any address it liked for the
 * limits keyed by address.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { clientAddress, config, EDGE_CLIENT_ADDRESS_HEADER, EDGE_SECRET_HEADER } from "../control/http.mjs";
import { freeTenant, openSocket } from "./helpers.mjs";

const SECRET = config(env).edgeSecret;
const CLIENT = "198.51.100.7";
const DIRECT = "203.0.113.9";
const request = (headers) => new Request("https://t.example/", { headers: { "cf-connecting-ip": DIRECT, ...headers } });
const vouched = (secret = SECRET, ip = CLIENT) => ({ [EDGE_CLIENT_ADDRESS_HEADER]: ip, [EDGE_SECRET_HEADER]: secret });

describe("clientAddress", () => {
  const cfg = { edgeSecret: SECRET };

  it("is Cloudflare's address when no edge speaks", () => {
    expect(clientAddress(request({}), cfg)).toEqual({ ip: DIRECT });
  });

  it("is the edge's claim when the claim carries the edge's secret", () => {
    expect(clientAddress(request(vouched()), cfg)).toEqual({ ip: CLIENT });
    expect(clientAddress(request(vouched(SECRET, "2001:db8::7")), cfg)).toEqual({ ip: "2001:db8::7" });
  });

  it("refuses a claim without the secret, with another secret, or of no address", () => {
    const wrong = SECRET.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
    for (const headers of [
      { [EDGE_CLIENT_ADDRESS_HEADER]: CLIENT },
      vouched(wrong),
      vouched(SECRET.slice(1)),
      vouched(""),
      vouched(SECRET, "not an address"),
      { [EDGE_SECRET_HEADER]: SECRET },
    ]) {
      expect(clientAddress(request(headers), cfg).refusal?.status, JSON.stringify(headers)).toBe(403);
    }
  });

  it("believes no claim, and refuses none, where no edge secret is configured", () => {
    expect(clientAddress(request(vouched()), { edgeSecret: null })).toEqual({ ip: DIRECT });
    expect(clientAddress(request({ [EDGE_CLIENT_ADDRESS_HEADER]: CLIENT }), { edgeSecret: null })).toEqual({ ip: DIRECT });
  });
});

describe("a workspace's socket behind the edge", () => {
  it("is accepted with the edge's secret and refused with a forged one", async () => {
    const { slug } = await freeTenant("edge");
    const { ws, refused } = await openSocket(slug, null, vouched());
    expect(refused).toBeUndefined();
    ws.close();

    const forged = await openSocket(slug, null, vouched("b6".repeat(32)));
    expect(forged.ws).toBeUndefined();
    expect(forged.refused.status).toBe(403);
    expect((await forged.refused.json()).error).toBe("edge-unauthenticated");
  });
});
