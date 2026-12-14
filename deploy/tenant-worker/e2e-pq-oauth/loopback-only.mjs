/**
 * The harness may only ever talk to this machine. Imported first by run.mjs, before Playwright or
 * anything else: it wraps net.Socket.prototype.connect, under which http, https/tls, undici
 * (Node's fetch), ws and Playwright's own in-process requests (route.fetch, APIRequestContext) all
 * open their sockets, so no client in this process can reach another address.
 *
 *   IP literal   checked at once; refused before any handle connects.
 *   hostname     the socket's lookup is wrapped: the resolved addresses are checked inside the
 *                lookup callback, before net ever calls connect, so a refused name sends no SYN.
 *   path         a Unix socket or pipe: local by definition, allowed.
 *
 * A refusal destroys the socket with a LoopbackOnlyViolation, is recorded here, and is reported
 * to every onViolation() listener at once; run.mjs aborts the run on it and exits non-zero at the
 * end even if a step swallowed the request's error. local-hosts.mjs still routes the workspace's
 * names to 127.0.0.1: this is the backstop, not the router.
 */
import dns from "node:dns";
import net from "node:net";

export class LoopbackOnlyViolation extends Error {
  constructor(host, address, stage) {
    super(`LoopbackOnlyViolation: ${host} -> ${address}`);
    this.name = "LoopbackOnlyViolation";
    this.code = "E_LOOPBACK_ONLY";
    this.host = host;
    this.address = address;
    this.stage = stage;
  }
}

const recorded = [];
const listeners = [];

/** Every violation so far, oldest first. */
export const violations = () => [...recorded];

/** Calls `listener(violation)` for each violation from now on. */
export const onViolation = (listener) => { listeners.push(listener); };

export function isLoopback(address) {
  if (net.isIPv4(address)) return address.split(".")[0] === "127";
  const v6 = address.toLowerCase();
  if (v6 === "::1" || v6 === "0:0:0:0:0:0:0:1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  return mapped !== null && isLoopback(mapped[1]);
}

function violate(host, address, stage) {
  const violation = new LoopbackOnlyViolation(host, address, stage);
  recorded.push(violation);
  console.error(violation.message);
  for (const listener of listeners) listener(violation);
  return violation;
}

/** `lookup` (or dns.lookup, read at call time so local-hosts.mjs's pinning applies), refusing non-loopback answers. */
function guardedLookup(lookup) {
  return (hostname, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    const opts = typeof options === "function" ? {} : options;
    const resolve = lookup ?? dns.lookup;
    resolve.call(dns, hostname, opts, (err, address, family) => {
      if (err) return done(err);
      const answers = Array.isArray(address) ? address.map((a) => a.address) : [address];
      const outside = answers.find((a) => !isLoopback(a));
      if (outside !== undefined) return done(violate(hostname, outside, "lookup"));
      return done(null, address, family);
    });
  };
}

/** The connect call's options object, normalising the (port, host, cb) and (path, cb) forms. */
function optionsOf(args) {
  const [first] = args;
  if (Array.isArray(first)) return { options: first[0], args };
  if (first !== null && typeof first === "object") return { options: first, args };
  if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
    const host = typeof args[1] === "string" ? args[1] : "localhost";
    const cb = args.find((a) => typeof a === "function");
    const options = { port: Number(first), host };
    return { options, args: cb ? [options, cb] : [options] };
  }
  return { options: { path: first }, args };
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...callArgs) {
  const { options, args } = optionsOf(callArgs);
  if (options.path) return realConnect.apply(this, args);
  const host = options.host ?? "localhost";
  if (net.isIP(host)) {
    if (!isLoopback(host)) {
      const violation = violate(host, host, "literal");
      process.nextTick(() => this.destroy(violation));
      return this;
    }
    return realConnect.apply(this, args);
  }
  options.lookup = guardedLookup(options.lookup);
  return realConnect.apply(this, args);
};
