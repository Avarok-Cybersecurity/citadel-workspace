// What check-knobs.mjs measures the lab's network with, run on one of its machines.
//   probe.mjs echo <ip> <port>                                answers UDP and TCP with what it got
//   probe.mjs udp <ip> <port> <payload bytes> <count> <every ms>  -> { received, rtts }
//   probe.mjs send <ip> <port>                               -> { errors: [code, ...] }
//   probe.mjs tcp <ip> <port>                                 -> { connected }
//   probe.mjs stun <local ip> <server ip:port>...             -> { mapped: ["ip:port" or null, ...] }
//   probe.mjs punch <server ip:port> <wait ms>                prints its mapped address, reads the
//       other end's from standard input, waits, knocks for 2 s  -> { heard }
//   probe.mjs held <local ip> <ip> <port> <for ms>            -> { answered: [ms since start, ...] }
import { createSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { connect, createServer } from 'node:net';

/** Test bound (PCND): longer than any delay the checks set, both ways and queued. */
const ANSWER_MS = 1_500;
const MAGIC_COOKIE = 0x2112a442;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (result) => { process.stdout.write(`${JSON.stringify(result)}\n`); process.exit(0); };

async function bound(address) {
    const socket = createSocket('udp4');
    // A refused or unroutable send is the finding, not a failure of the probe.
    socket.on('error', () => {});
    await new Promise((resolve) => { socket.bind(0, address, resolve); });
    return socket;
}

function echo(ip, port) {
    const udp = createSocket('udp4');
    udp.on('message', (message, from) => udp.send(message, from.port, from.address));
    udp.bind(port, ip);
    createServer((socket) => { socket.on('error', () => {}); socket.pipe(socket); }).listen(port, ip, () => console.log('echo ready'));
}

async function udp(ip, port, bytes, count, everyMs) {
    const socket = await bound('0.0.0.0');
    const rtts = [];
    socket.on('message', (message) => rtts.push(performance.now() - message.readDoubleBE(0)));
    const start = performance.now();
    for (let sent = 0; sent < count; sent += 1) {
        await wait(Math.max(0, start + sent * everyMs - performance.now()));
        const datagram = Buffer.alloc(bytes);
        datagram.writeDoubleBE(performance.now(), 0);
        socket.send(datagram, port, ip);
    }
    await wait(ANSWER_MS);
    say({ received: rtts.length, rtts });
}

/** What the system says to a few datagrams it is asked to send; nothing, on a network that drops. */
async function send(ip, port) {
    const socket = await bound('0.0.0.0');
    const errors = [];
    for (let i = 0; i < 20; i += 1) {
        socket.send(Buffer.alloc(100), port, ip, (error) => { if (error) errors.push(error.code); });
        await wait(200);
    }
    say({ errors });
}

function tcp(ip, port) {
    const socket = connect({ host: ip, port });
    socket.setTimeout(ANSWER_MS, () => say({ connected: false }));
    socket.on('error', () => say({ connected: false }));
    socket.on('connect', () => socket.write('?'));
    socket.on('data', () => say({ connected: true }));
}

/** The address each server saw one socket at (RFC 8489 XOR-MAPPED-ADDRESS, IPv4). */
async function stun(local, servers) {
    say({ mapped: await mappedOn(await bound(local), servers) });
}

async function mappedOn(socket, servers) {
    const mapped = [];
    for (const server of servers) {
        const [ip, port] = server.split(':');
        const request = Buffer.alloc(20);
        request.writeUInt16BE(0x0001, 0);
        request.writeUInt32BE(MAGIC_COOKIE, 4);
        randomBytes(12).copy(request, 8);
        const answer = await Promise.race([new Promise((resolve) => { socket.once('message', resolve); }),
            (async () => { socket.send(request, Number(port), ip); await wait(ANSWER_MS); return null; })()]);
        mapped.push(answer === null ? null : mappedAddress(answer));
    }
    return mapped;
}

function mappedAddress(message) {
    for (let at = 20; at + 4 <= message.length;) {
        const length = message.readUInt16BE(at + 2);
        if (message.readUInt16BE(at) === 0x0020) {
            const address = (message.readUInt32BE(at + 8) ^ MAGIC_COOKIE) >>> 0;
            const ip = [24, 16, 8, 0].map((shift) => (address >>> shift) & 255).join('.');
            return `${ip}:${message.readUInt16BE(at + 6) ^ (MAGIC_COOKIE >>> 16)}`;
        }
        at += 4 + length + ((4 - (length % 4)) % 4);
    }
    return null;
}

/** Two of these at once, told of each other, are a hole punch. */
async function punch(server, waitMs) {
    const socket = await bound('0.0.0.0');
    console.log((await mappedOn(socket, [server]))[0]);
    const [ip, port] = await new Promise((resolve) => { process.stdin.once('data', (line) => resolve(String(line).trim().split(':'))); });
    let heard = 0;
    socket.on('message', (_, from) => { if (from.address === ip) heard += 1; });
    await wait(waitMs);
    for (let i = 0; i < 20; i += 1) {
        socket.send(Buffer.alloc(100), Number(port), ip);
        await wait(100);
    }
    await wait(ANSWER_MS);
    say({ heard });
}

/** One UDP socket kept for `forMs`, asking every 100 ms: when it was answered. */
async function held(local, ip, port, forMs) {
    const socket = await bound(local);
    const start = performance.now();
    const answered = [];
    socket.on('message', () => answered.push(Math.round(performance.now() - start)));
    console.log('held');
    while (performance.now() - start < forMs) {
        socket.send(Buffer.alloc(100), port, ip);
        await wait(100);
    }
    say({ answered });
}

const [mode, ...args] = process.argv.slice(2);
const modes = {
    echo: () => echo(args[0], Number(args[1])),
    udp: () => udp(args[0], ...args.slice(1).map(Number)),
    send: () => send(args[0], Number(args[1])),
    tcp: () => tcp(args[0], Number(args[1])),
    stun: () => stun(args[0], args.slice(1)),
    punch: () => punch(args[0], Number(args[1])),
    held: () => held(args[0], args[1], Number(args[2]), Number(args[3])),
};
if (modes[mode] === undefined) throw new Error('usage: see the top of probe.mjs');
await modes[mode]();
