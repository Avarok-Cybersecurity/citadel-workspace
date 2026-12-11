// Static files for the E2E page, on 127.0.0.1 only. Usage: node serve.mjs <root> <port>
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const [root, portArg] = process.argv.slice(2);
if (!root || !portArg) throw new Error('usage: node serve.mjs <root> <port>');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };

createServer(async (req, res) => {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!path.startsWith(normalize(root) + sep)) { res.writeHead(403).end(); return; }
    try {
        const body = await readFile(path.endsWith(sep) ? join(path, 'index.html') : path);
        res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch {
        res.writeHead(404).end();
    }
}).listen(Number(portArg), '127.0.0.1', () => console.log(`serving ${root} on http://127.0.0.1:${portArg}`));
