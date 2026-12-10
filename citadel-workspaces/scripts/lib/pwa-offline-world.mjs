/**
 * The world check-pwa-offline.mjs measures: a preview server it can take away, and a wait for the
 * kept agent binary that actually waits.
 *
 * Both exist because the check was green about things it never saw:
 *
 * - `context.setOffline(true)` does not cut off the service worker's own fetches. A cache-first
 *   miss went to the network and came back 200, so "offline, the binary is still served" passed
 *   with the agent's cache empty. Offline here means the server is gone, as it is for a phone.
 * - `page.waitForFunction(async () => …)` resolves at once: the predicate returns a Promise, and a
 *   Promise is truthy. "The first start keeps the binary" passed before any start, and the check
 *   went offline while the first document was still starting its agent. That start failed with
 *   "the agent module failed to load: TypeError: Failed to fetch", and the check, which listens
 *   across the reload, blamed the offline start for it.
 */
import { connect } from 'node:net';
import { endPreviewGroup, spawnPreviewGroup } from './preview-world.mjs';

const POLL_MS = 250;

async function answers(origin) {
  try {
    return (await fetch(origin)).ok;
  } catch {
    return false; // Not listening.
  }
}

/**
 * Whether a FRESH connection to the port is accepted. Not `fetch`: its pool keeps a socket alive
 * across calls, so a stopped server could look up through a connection opened before the stop.
 */
function accepts(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: 'localhost', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function until(condition, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return false;
}

/** `vite preview` on `port`, which the check can stop (the network gone) and start again. */
export function previewServer(appRoot, port, timeoutMs) {
  const origin = `http://localhost:${port}`;
  let proc = null;
  return {
    async start() {
      proc = spawnPreviewGroup(appRoot, port);
      if (!(await until(() => answers(origin), timeoutMs))) throw new Error(`preview server did not start on ${origin} within ${timeoutMs}ms`);
    },
    async stop() {
      if (proc !== null) endPreviewGroup(proc);
      proc = null;
      if (!(await until(async () => !(await accepts(port)), timeoutMs))) throw new Error(`port ${port} still accepts connections ${timeoutMs}ms after the preview server was stopped`);
    },
    kill() {
      if (proc !== null) endPreviewGroup(proc);
    },
  };
}

/** Whether the page's `cacheName` holds a URL whose path matches `pattern`, waited for in Node. */
export function keptInCache(page, cacheName, pattern, timeoutMs) {
  return until(() => page.evaluate(async ([name, source]) => {
    const keys = await (await caches.open(name)).keys();
    return keys.some((k) => new RegExp(source).test(new URL(k.url).pathname));
  }, [cacheName, pattern.source]), timeoutMs);
}
