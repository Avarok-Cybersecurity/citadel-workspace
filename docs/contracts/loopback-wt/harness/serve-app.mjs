// The built UI over plain http://localhost (a secure context, so WebTransport works, and no
// certificate override that could also relax the agent's pinning). The CSP and meta are the
// production ones, read from docker/ui/nginx.conf.template by the repo's own reader. Every
// request line is recorded, so a check can show the #wt= fragment never reached a server.
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/** The repository root: this file is in docs/contracts/loopback-wt/harness/. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const WT = ROOT;
const { productionCsp } = await import(`${WT}/scripts/lib/serve-like-production.mjs`);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

/** `tls`: {cert, key} paths to serve https (Firefox's run), else http. */
export function serveApp(port, agentOrigin, tls) {
  const root = resolve(`${WT}/citadel-workspaces/dist`);
  const csp = productionCsp(`${WT}/docker/ui/nginx.conf.template`, agentOrigin, '');
  const seen = [];
  const handler = (req, res) => {
    seen.push({ url: req.url ?? '', headers: JSON.stringify(req.headers) });
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const candidate = resolve(join(root, normalize(urlPath)));
    let file = candidate.startsWith(root + '/') ? candidate : join(root, 'index.html');
    let body;
    try { body = readFileSync(file); } catch { file = join(root, 'index.html'); body = readFileSync(file); }
    if (extname(file) === '.html') body = Buffer.from(body.toString('utf8').replace('name="citadel-loopback-agent" content=""', `name="citadel-loopback-agent" content="${agentOrigin}"`));
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': csp, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const server = tls ? createTlsServer({ cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, handler) : createServer(handler);
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r({ server, seen, csp })));
}
