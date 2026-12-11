/** Node's links to a TURN server (turn-client.mjs), and the plain UDP peer of relay-check.mjs. */
import { createHash } from "node:crypto";
import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import { knock } from "./relay-check.mjs";
import { Framer, parse } from "./stun.mjs";

export const md5 = async (bytes) => new Uint8Array(createHash("md5").update(bytes).digest());

/** `host`'s address in `family` (4 or 6), so each family is checked by itself. */
export const resolve = async (host, family) => (net.isIP(host) ? host : (await dns.lookup(host, { family })).address);

export const connect = (server) => ({ udp: udpLink, tcp: streamLink, tls: streamLink })[server.transport](server);

async function udpLink({ ip, port, family }) {
  const socket = dgram.createSocket(family === 6 ? "udp6" : "udp4");
  await new Promise((ok, fail) => {
    socket.once("error", fail);
    socket.connect(port, ip, () => (socket.off("error", fail), ok()));
  });
  // An ICMP refusal is not an answer: the request's own timeout decides.
  socket.on("error", () => {});
  return {
    stream: false,
    send: (bytes) => socket.send(bytes, () => {}),
    onMessage: (take) => socket.on("message", (bytes) => take(new Uint8Array(bytes))),
    onClose: () => {},
    close: () => socket.close(),
  };
}

async function streamLink({ transport, host, ip, port, ca, timeoutMs }) {
  const socket = transport === "tls" ? tls.connect({ host: ip, port, servername: host, ca, minVersion: "TLSv1.2" }) : net.connect(port, ip);
  const ready = transport === "tls" ? "secureConnect" : "connect";
  await new Promise((ok, fail) => {
    const late = setTimeout(() => socket.destroy(new Error(`no ${transport} connection in ${timeoutMs} ms`)), timeoutMs);
    socket.once("error", (e) => (clearTimeout(late), fail(e)));
    socket.once(ready, () => (clearTimeout(late), ok()));
  });
  socket.setNoDelay(true);
  let lost = "ended";
  socket.on("error", (e) => (lost = e.message));
  const framer = new Framer();
  return {
    stream: true,
    certificate: () => (transport === "tls" ? socket.getPeerCertificate() : null),
    send: (bytes) => socket.write(bytes),
    onMessage: (take) =>
      socket.on("data", (chunk) => {
        try {
          for (const message of framer.push(new Uint8Array(chunk))) take(message);
        } catch (e) {
          socket.destroy(e);
        }
      }),
    onClose: (tell) => socket.on("close", () => tell(lost)),
    close: () => socket.end(),
  };
}

/** A UDP socket outside the server, on `port` (0: any); `stun` (`{ip, port}`) tells it its own public address. */
export async function udpPeer({ family, stun, port, timeoutMs }) {
  const socket = dgram.createSocket(family === 6 ? { type: "udp6", ipv6Only: true } : "udp4");
  await new Promise((ok, fail) => (socket.once("error", fail), socket.bind(port, () => (socket.off("error", fail), ok()))));
  socket.on("error", () => {});
  const sendTo = (to, bytes) => socket.send(bytes, to.port, to.ip, () => {});
  const receive = (accepts, ms) =>
    new Promise((ok, fail) => {
      const take = (bytes) => accepts(new Uint8Array(bytes)) && (stop(), ok(new Uint8Array(bytes)));
      const stop = () => (clearTimeout(timer), socket.off("message", take));
      const timer = setTimeout(() => (stop(), fail(new Error(`nothing reached the UDP peer in ${ms} ms`))), ms);
      socket.on("message", take);
    });
  return {
    sendTo,
    receive,
    publicAddress: async () => {
      const answer = receive((bytes) => parse(bytes)?.mapped !== undefined, timeoutMs);
      const request = await knock();
      const again = setInterval(() => sendTo(stun, request), 500);
      sendTo(stun, request);
      try {
        return parse(await answer).mapped;
      } finally {
        clearInterval(again);
      }
    },
    close: () => socket.close(),
  };
}
