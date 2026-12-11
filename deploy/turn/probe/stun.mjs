/**
 * The STUN/TURN messages a relay check sends and reads (RFC 8489, RFC 8656). Pure apart from the
 * HMAC; no sockets. Shared by the Worker's scheduled check and the command line (cli.mjs).
 */
import { hmacSha1 } from "./credentials.mjs";

export const METHOD = { binding: 0x001, allocate: 0x003, refresh: 0x004, send: 0x006, data: 0x007, createPermission: 0x008 };
export const CLASS = { request: 0x000, indication: 0x010, success: 0x100, error: 0x110 };
const ATTR = {
  username: 0x0006, integrity: 0x0008, errorCode: 0x0009, lifetime: 0x000d, peerAddress: 0x0012, data: 0x0013, realm: 0x0014,
  nonce: 0x0015, relayedAddress: 0x0016, requestedFamily: 0x0017, requestedTransport: 0x0019, mappedAddress: 0x0020,
};
const COOKIE = 0x2112a442;
const HEADER = 20;
const FAMILY = { 4: 0x01, 6: 0x02 };
const PROTOCOL = { udp: 17, tcp: 6 };
const utf8 = new TextEncoder();

const u32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const typeOf = (method, cls) => (method & 0xf) | ((method & 0x70) << 1) | ((method & 0xf80) << 2) | cls;
const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
};

/** Sixteen bytes of an IPv6 address, or four of an IPv4 one; throws on anything else. */
export function ipBytes(ip) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.every((n) => n <= 255)) return Uint8Array.from(parts);
  } else if (/^[0-9a-f:]+$/i.test(ip)) {
    const [head, tail, extra] = ip.split("::");
    const groups = (s) => (s ? s.split(":") : []);
    const missing = 8 - groups(head).length - groups(tail).length;
    if (extra === undefined && (tail === undefined ? missing === 0 : missing >= 1)) {
      const all = [...groups(head), ...Array(tail === undefined ? 0 : missing).fill("0"), ...groups(tail)];
      if (all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return Uint8Array.from(all.flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]));
    }
  }
  throw new Error(`not an IP address: ${ip}`);
}

const ipText = (b) => (b.length === 4 ? b.join(".") : Array.from({ length: 8 }, (_, i) => ((b[2 * i] << 8) | b[2 * i + 1]).toString(16)).join(":"));
export const sameAddress = (a, b) => a.port === b.port && equal(ipBytes(a.ip), ipBytes(b.ip));

const mask = (bytes, tid) => bytes.map((v, i) => v ^ concat(u32(COOKIE), tid)[i]);
function xorAddress({ ip, port }, tid) {
  const bytes = ipBytes(ip);
  const p = port ^ (COOKIE >>> 16);
  return concat(Uint8Array.of(0, FAMILY[bytes.length === 4 ? 4 : 6], p >> 8, p & 255), mask(bytes, tid));
}
const readAddress = (v, tid) => ({ ip: ipText(mask(v.slice(4), tid)), port: ((v[2] << 8) | v[3]) ^ (COOKIE >>> 16) });

const attribute = (type, value) =>
  concat(Uint8Array.of(type >> 8, type & 255, value.length >> 8, value.length & 255), value, new Uint8Array((4 - (value.length % 4)) % 4));

/** The attributes a check sends, by name. */
export const attr = {
  username: (s) => () => attribute(ATTR.username, utf8.encode(s)),
  realm: (s) => () => attribute(ATTR.realm, utf8.encode(s)),
  nonce: (s) => () => attribute(ATTR.nonce, utf8.encode(s)),
  lifetime: (seconds) => () => attribute(ATTR.lifetime, u32(seconds)),
  transport: (name) => () => attribute(ATTR.requestedTransport, Uint8Array.of(PROTOCOL[name], 0, 0, 0)),
  family: (version) => () => attribute(ATTR.requestedFamily, Uint8Array.of(FAMILY[version], 0, 0, 0)),
  peer: (address) => (tid) => attribute(ATTR.peerAddress, xorAddress(address, tid)),
  data: (bytes) => () => attribute(ATTR.data, bytes),
};

const header = (type, length, tid) => concat(Uint8Array.of(type >> 8, type & 255, length >> 8, length & 255), u32(COOKIE), tid);

/** A message's bytes; with `key` (the long-term credential's), it carries MESSAGE-INTEGRITY. */
export async function build({ method, cls, tid, attrs, key }) {
  const body = concat(...attrs.map((a) => a(tid)));
  if (key === null) return concat(header(typeOf(method, cls), body.length, tid), body);
  const covered = concat(header(typeOf(method, cls), body.length + 24, tid), body);
  return concat(covered, attribute(ATTR.integrity, await hmacSha1(key, covered)));
}

/** The message in `bytes`, or null when they are not one whole STUN message. */
export function parse(bytes) {
  if (bytes.length < HEADER || bytes[0] & 0xc0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint16(2);
  if (view.getUint32(4) !== COOKIE || length % 4 !== 0 || bytes.length !== HEADER + length) return null;
  const type = view.getUint16(0);
  const message = { method: (type & 0xf) | ((type & 0xe0) >> 1) | ((type & 0x3e00) >> 2), cls: type & 0x110, tid: bytes.slice(8, HEADER), raw: bytes, integrityAt: null };
  for (let at = HEADER; at < bytes.length; ) {
    const [kind, size] = [view.getUint16(at), view.getUint16(at + 2)];
    const value = bytes.slice(at + 4, at + 4 + size);
    if (value.length !== size) return null;
    if (kind === ATTR.integrity) {
      message.integrityAt = at;
      break; // whatever follows is not covered by it, so it is not read
    }
    readAttribute(message, kind, value);
    at += 4 + size + ((4 - (size % 4)) % 4);
  }
  return message;
}

function readAttribute(message, kind, value) {
  const text = () => new TextDecoder().decode(value);
  if (kind === ATTR.realm) message.realm = text();
  else if (kind === ATTR.nonce) message.nonce = text();
  else if (kind === ATTR.data) message.data = value;
  else if (kind === ATTR.errorCode && value.length >= 4) message.error = (value[2] & 7) * 100 + value[3];
  else if (kind === ATTR.lifetime && value.length === 4) message.lifetime = new DataView(value.buffer).getUint32(0);
  else if (value.length === 8 || value.length === 20) {
    if (kind === ATTR.relayedAddress) message.relayed = readAddress(value, message.tid);
    else if (kind === ATTR.mappedAddress) message.mapped = readAddress(value, message.tid);
    else if (kind === ATTR.peerAddress) message.peer = readAddress(value, message.tid);
  }
}

/** Whether `message` carries a MESSAGE-INTEGRITY made with `key`: the server knows the secret too. */
export async function verifies(message, key) {
  if (message.integrityAt === null) return false;
  const covered = message.raw.slice(0, message.integrityAt);
  const length = message.integrityAt - HEADER + 24;
  covered.set([length >> 8, length & 255], 2);
  return equal(message.raw.slice(message.integrityAt + 4, message.integrityAt + 24), await hmacSha1(key, covered));
}

/** Whole messages out of a TCP or TLS byte stream, which may split or join them. */
export class Framer {
  #held = new Uint8Array(0);

  push(chunk) {
    this.#held = concat(this.#held, chunk);
    const messages = [];
    while (this.#held.length >= HEADER) {
      // ChannelData (first two bits 01) is never asked for, so anything else here is not TURN.
      if (this.#held[0] & 0xc0) throw new Error("the server sent something that is not STUN");
      const size = HEADER + ((this.#held[2] << 8) | this.#held[3]);
      if (this.#held.length < size) break;
      messages.push(this.#held.slice(0, size));
      this.#held = this.#held.slice(size);
    }
    return messages;
  }
}
