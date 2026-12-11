// A TLS edge in front of the E2E server's plaintext WebSocket listener, as an HTTP edge
// (a Cloudflare Worker, a reverse proxy) stands in front of a real one: it terminates TLS
// with the given certificate and pipes the bytes to the upstream port. On 127.0.0.1 only.
// Usage: node tls-edge.mjs <listen port> <upstream port> <cert.pem> <key.pem>
import { createServer } from 'node:tls';
import { connect } from 'node:net';
import { readFileSync } from 'node:fs';

const [listen, upstream, certPath, keyPath] = process.argv.slice(2);
if (!listen || !upstream || !certPath || !keyPath) throw new Error('usage: node tls-edge.mjs <listen> <upstream> <cert> <key>');

createServer({ cert: readFileSync(certPath), key: readFileSync(keyPath) }, (tls) => {
    const plain = connect(Number(upstream), '127.0.0.1');
    tls.pipe(plain).pipe(tls);
    const end = () => { tls.destroy(); plain.destroy(); };
    tls.on('error', end);
    plain.on('error', end);
    console.log(`tls edge: ${tls.servername ?? '(no SNI)'} -> 127.0.0.1:${upstream}`);
})
    .on('tlsClientError', (err) => console.log(`tls edge refused a handshake: ${err.message}`))
    .listen(Number(listen), '127.0.0.1', () => console.log(`tls edge on 127.0.0.1:${listen} -> 127.0.0.1:${upstream}`));
