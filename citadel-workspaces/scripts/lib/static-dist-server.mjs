/**
 * A plain static server over a copy of dist/, for the PWA update checks: they rewrite files
 * mid-session (a deployment is new sw.js bytes), which `vite preview` does not allow.
 *
 * `delay(req)` may return a promise to hold a response until it settles: how a check makes a
 * new worker's precache slow, as it is on a phone on cellular.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

/** Serve `root` on `port`; resolves to the server once it listens. */
export function serveStatic(root, port, origin, delay) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    // normalize + prefix check: a static server that joins user input straight
    // onto a root will serve /../../etc/passwd.
    const target = normalize(join(root, decodeURIComponent(url.pathname)));
    let file = target.startsWith(root) ? target : root;
    if (!existsSync(file) || extname(file) === '') file = join(root, 'index.html');
    try {
      await delay(req);
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        // The update algorithm must see the network copy of sw.js, not a cached one.
        'Cache-Control': 'no-cache',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((ok) => server.listen(port, () => ok(server)));
}

/** No response is held. */
export const NO_DELAY = async () => undefined;
