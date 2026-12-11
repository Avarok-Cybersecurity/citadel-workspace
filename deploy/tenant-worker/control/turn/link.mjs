/**
 * The Worker's link to a TURN server (deploy/turn/probe/turn-client.mjs), over TCP or TLS. Workers
 * cannot send UDP; the check over UDP runs elsewhere (.github/workflows/turn-check.yml).
 */
import { connect } from "cloudflare:sockets";
import { Framer } from "../../../turn/probe/stun.mjs";

export const md5 = async (bytes) => new Uint8Array(await crypto.subtle.digest("MD5", bytes));

const within = (promise, ms, what) => {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} in ${ms} ms`)), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

/** An open link to `{host, port, tls}`, or a rejection within `timeoutMs`. TLS verifies the host's certificate. */
export async function openLink({ host, port, tls, timeoutMs }) {
  const socket = connect({ hostname: host, port }, { secureTransport: tls ? "on" : "off", allowHalfOpen: false });
  socket.closed.catch(() => {}); // told by the read loop below
  try {
    await within(socket.opened, timeoutMs, `${host}:${port} did not open`);
  } catch (e) {
    socket.close().catch(() => {});
    throw e;
  }
  const writer = socket.writable.getWriter();
  let take = () => {};
  let tell = () => {};
  let writing = Promise.resolve();
  void (async () => {
    const reader = socket.readable.getReader();
    const framer = new Framer();
    try {
      for (let read = await reader.read(); !read.done; read = await reader.read()) for (const message of framer.push(read.value)) take(message);
      tell("ended");
    } catch (e) {
      tell(e?.message ?? String(e));
    }
  })();
  return {
    stream: true,
    send: (bytes) => (writing = writing.then(() => writer.write(bytes)).catch(() => {})),
    onMessage: (fn) => (take = fn),
    onClose: (fn) => (tell = fn),
    close: () => void writing.then(() => socket.close()).catch(() => {}),
  };
}
