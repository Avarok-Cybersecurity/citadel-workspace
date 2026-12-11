// Answers STUN binding requests (RFC 5389 §7.3) on 127.0.0.1, one UDP port each, so the
// browsers' ICE agents finish gathering at once. The same job the SDK's wasm_test_server does
// on its fixed ports; here the ports are the caller's. Usage: node stun.mjs <port> <port> <port>
import { createSocket } from 'node:dgram';

const MAGIC_COOKIE = 0x2112a442;
const ports = process.argv.slice(2).map(Number);
if (ports.length === 0 || ports.some((p) => !Number.isInteger(p) || p <= 0)) throw new Error('usage: node stun.mjs <port>...');

/** The binding success response to `request` from `from`, or null when it is not a binding request. */
function bindingSuccess(request, from) {
    if (request.length < 20 || request.readUInt16BE(0) !== 0x0001 || request.readUInt32BE(4) !== MAGIC_COOKIE) return null;
    const ip = from.address.split('.').map(Number);
    if (from.family !== 'IPv4' || ip.length !== 4) return null;
    const response = Buffer.alloc(32);
    response.writeUInt16BE(0x0101, 0);
    response.writeUInt16BE(12, 2);
    request.copy(response, 4, 4, 20); // cookie + transaction id
    response.writeUInt16BE(0x0020, 20); // XOR-MAPPED-ADDRESS
    response.writeUInt16BE(8, 22);
    response.writeUInt8(0, 24);
    response.writeUInt8(0x01, 25);
    response.writeUInt16BE(from.port ^ (MAGIC_COOKIE >>> 16), 26);
    const xored = ((ip[0] << 24) | (ip[1] << 16) | (ip[2] << 8) | ip[3]) ^ MAGIC_COOKIE;
    response.writeUInt32BE(xored >>> 0, 28);
    return response;
}

for (const port of ports) {
    const socket = createSocket('udp4');
    socket.on('message', (msg, from) => {
        const response = bindingSuccess(msg, from);
        if (response) socket.send(response, from.port, from.address);
    });
    socket.bind(port, '127.0.0.1', () => console.log(`stun on 127.0.0.1:${port}`));
}
