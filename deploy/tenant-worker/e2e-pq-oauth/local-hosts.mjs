/**
 * The workspace's hosts, resolved to the local `wrangler dev` for this process only: Node's
 * sockets (fetch, the proof client's WebSocket) look names up through `dns.lookup`, so pinning it
 * here sends https://work.avarok.net and https://<slug>.work.avarok.net to 127.0.0.1 and refuses to
 * resolve any other *.avarok.net name, so nothing in this harness can reach production.
 */
import dns from "node:dns";

export function pinHosts(hosts) {
  const real = dns.lookup;
  dns.lookup = (hostname, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    const all = typeof options === "object" && options?.all;
    if (hosts.includes(hostname)) {
      return process.nextTick(() => (all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4)));
    }
    if (/(^|\.)avarok\.net$/.test(hostname)) {
      return process.nextTick(() => done(Object.assign(new Error(`${hostname} is not a local host here`), { code: "ENOTFOUND" })));
    }
    return real.call(dns, hostname, options, callback);
  };
}
