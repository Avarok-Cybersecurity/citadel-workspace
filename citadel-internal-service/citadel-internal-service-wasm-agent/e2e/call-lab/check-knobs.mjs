// Every condition the call lab claims to make, seen to happen: each knob is asked the same question
// with it off, where the packets must pass, and on, where they must not (or must arrive late, or
// fewer). A knob that did nothing would make every number the lab prints a claim about nothing.
// `inert` turns every knob into nothing and expects each check that needs one to fail: the checks'
// own control. Usage (root, Linux): node check-knobs.mjs working|inert
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { HERE, net, OPEN, plan, sleep } from './plan.mjs';

const mode = process.argv[2];
if (!['working', 'inert'].includes(mode)) throw new Error('usage: check-knobs.mjs working|inert');
const inert = mode === 'inert';
const PROBE = join(HERE, 'probe.mjs');
const ECHO = plan.SERVER_WS;
const OTHER_PORT = 9000;
/** The routers' MTU rule counts whole IPv4 packets: 20 bytes of IPv4 header, 8 of UDP or ICMP. */
const HEADERS = 28;

const probe = (...args) => probeOn(plan.NS_A, ...args);
const probeOn = (ns, ...args) => {
    const { code, out } = net.run(ns, process.execPath, [PROBE, ...args]);
    assert.equal(code, 0, `probe ${args.join(' ')} failed: ${out}`);
    return JSON.parse(out.trim().split('\n').at(-1));
};
const home = (change) => net.knobs(plan.NS_HOME_A, { ...OPEN, ...(inert ? {} : change) });
const vpnOn = (who, mtu) => { if (!inert) net.vpnOn(who, mtu); };
const vpnOff = (who) => { if (!inert) net.vpnOff(who); };
const udp = (bytes, count, everyMs) => probe('udp', ECHO, OTHER_PORT, bytes, count, everyMs);
const tcp = (port) => probe('tcp', ECHO, port).connected;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ping = (size) => net.run(plan.NS_A, 'ping', ['-M', 'do', '-c', 3, '-i', 0.2, '-W', 1, '-s', size - HEADERS, ECHO]).code === 0;
const between = (value, low, high, what) => assert.ok(value >= low && value <= high, `${what}: ${value} is not within ${low}..${high}`);

/** One end of a hole punch: the address it is seen at, `tell` for the other's, and what it heard. */
function knocker(ns, waitMs) {
    const child = net.start(ns, process.execPath, [PROBE, 'punch', `${plan.STUN_1}:${plan.STUN_PORT}`, waitMs], { stdio: ['pipe', 'pipe', 'inherit'] });
    let said = '';
    const address = new Promise((resolve) => {
        child.stdout.on('data', (chunk) => { said += chunk; if (said.includes('\n')) resolve(said.split('\n')[0]); });
    });
    const result = new Promise((resolve) => { child.on('close', () => resolve(JSON.parse(said.trim().split('\n').at(-1)))); });
    return { address, result, tell: (peer) => child.stdin.write(`${peer}\n`) };
}

/** Needs no knob: these hold in `inert` too. */
const always = {
    'an open network passes everything': () => {
        assert.equal(udp(1000, 50, 5).received, 50);
        assert.ok(tcp(443) && tcp(OTHER_PORT) && ping(1500));
    },
    'home NAT keeps one outside port, and the loopback STUN addresses lead to the same servers': () => {
        const loopback = [0, 1, 2].map((i) => `127.0.0.1:${Number(plan.AGENT_STUN_PORT) + i}`);
        // Two sockets: one that asked a server under both its addresses would need two outside ports.
        for (const servers of [[`${plan.STUN_1}:${plan.STUN_PORT}`, `${plan.STUN_2}:${plan.STUN_PORT}`], loopback]) {
            const seen = probe('stun', '0.0.0.0', ...servers).mapped;
            assert.ok(seen.every((at) => at?.startsWith(`${plan.WAN_HOME_A}:`)), `seen as ${seen}`);
            assert.equal(new Set(seen).size, 1, `one address from every server: ${seen}`);
        }
    },
    'no machine finds a name, and each is told so at once': () => {
        for (const ns of [plan.NS_A, plan.NS_B]) {
            const since = Date.now();
            assert.notEqual(net.run(ns, 'getent', ['ahosts', 'api64.ipify.org']).code, 0);
            between(Date.now() - since, 0, 500, 'ms to be told');
        }
    },
    // Agents list their home addresses to each other, and a relay is asked to send there.
    "what the relay sends to a home's private address is lost without an error, as on the internet": () => {
        assert.deepEqual(probeOn(plan.NS_NET, 'send', `${plan.LAN_HOME_A}.10`, OTHER_PORT).errors, []);
    },
    'two homes reach each other directly, whichever knocks first': async () => {
        for (const [waitA, waitB] of [[0, 500], [500, 0]]) {
            const ends = [[plan.NS_A, waitA], [plan.NS_B, waitB]].map(([ns, waitMs]) => knocker(ns, waitMs));
            const [a, b] = await Promise.all(ends.map((end) => end.address));
            ends[0].tell(b);
            ends[1].tell(a);
            // Five of the 20 are over before the later one has knocked; a slow start may cost three more.
            for (const { heard } of await Promise.all(ends.map((end) => end.result))) between(heard, 12, 20, 'knocks heard');
        }
    },
};
const ofKnobs = {
    'MTU=1280 passes 1280 bytes and drops a 1300-byte packet that may not be fragmented': () => {
        assert.ok(ping(1300), 'the control: 1300 bytes cross without the knob');
        home({ MTU: 1280 });
        assert.ok(ping(1280), '1280 bytes cross');
        assert.ok(!ping(1300), '1300 bytes do not');
        assert.equal(udp(1280 - HEADERS, 10, 5).received, 10);
        assert.equal(udp(1300 - HEADERS, 10, 5).received, 0, 'nor as a UDP datagram');
        assert.ok(tcp(443), 'TCP keeps within it');
    },
    'UDP=off drops datagrams and leaves TCP': () => {
        home({ UDP: 'off' });
        assert.equal(udp(100, 10, 5).received, 0);
        assert.ok(tcp(OTHER_PORT));
    },
    'ONLY_TCP_443=1 leaves TCP on 443 alone': () => {
        home({ ONLY_TCP_443: 1 });
        assert.ok(tcp(443));
        assert.ok(!tcp(OTHER_PORT));
        assert.equal(udp(100, 10, 5).received, 0);
    },
    'LOSS_PCT=20 loses a fifth each way': () => {
        home({ LOSS_PCT: 20 });
        between(udp(100, 1000, 2).received / 1000, 0.56, 0.72, 'round trips that survive');
    },
    'DELAY_MS=50 adds 100 ms to a round trip, and JITTER_MS=20 spreads it': () => {
        const spread = (rtts) => { const s = [...rtts].sort((a, b) => a - b); return s[Math.floor(s.length * 0.9)] - s[Math.floor(s.length * 0.1)]; };
        home({ DELAY_MS: 50 });
        const steady = udp(100, 100, 10).rtts;
        between(median(steady), 100, 115, 'median round trip');
        home({ DELAY_MS: 50, JITTER_MS: 20 });
        const uneven = udp(100, 100, 10).rtts;
        between(spread(uneven), spread(steady) + 15, 90, 'the middle 80% spread over');
    },
    'RATE_KBIT=500 passes half of 1 Mbit/s': () => {
        home({ RATE_KBIT: 500 });
        between(udp(1000 - HEADERS, 500, 8).received / 500, 0.42, 0.62, 'share that gets through');
    },
    'joining the VPN moves the machine behind the company, silences its old sockets, and leaving undoes it': async () => {
        const stunOf = () => probe('stun', '0.0.0.0', `${plan.STUN_1}:${plan.STUN_PORT}`, `${plan.STUN_2}:${plan.STUN_PORT}`).mapped;
        const old = net.start(plan.NS_A, process.execPath, [PROBE, 'held', `${plan.LAN_HOME_A}.10`, ECHO, OTHER_PORT, 9_000], { stdio: ['ignore', 'pipe', 'inherit'] });
        let said = '';
        old.stdout.on('data', (chunk) => { said += chunk; });
        const ended = new Promise((resolve) => { old.on('close', resolve); });
        await sleep(2_000);
        vpnOn('a', 1400);
        const inside = stunOf();
        await sleep(1_000);
        vpnOff('a');
        const outside = stunOf();
        await ended;
        assert.ok(inside.every((at) => at.startsWith(`${plan.WAN_CORP_A}:`)), `inside: ${inside}`);
        assert.notEqual(inside[0], inside[1], 'the company NAT gives each destination its own port');
        assert.ok(outside.every((at) => at.startsWith(`${plan.WAN_HOME_A}:`)), `outside: ${outside}`);
        const { answered } = JSON.parse(said.trim().split('\n').at(-1));
        const silences = answered.slice(1).map((at, i) => at - answered[i]);
        assert.ok(answered[0] < 1_000 && Math.max(...silences) > 900, `the old socket fell silent and came back: ${answered}`);
    },
    'b joins its own company, and leaves it': () => {
        const seen = () => probeOn(plan.NS_B, 'stun', '0.0.0.0', `${plan.STUN_1}:${plan.STUN_PORT}`).mapped[0];
        vpnOn('b', 1400);
        const inside = seen();
        vpnOff('b');
        assert.ok(inside.startsWith(`${plan.WAN_CORP_B}:`), `inside: ${inside}`);
        assert.ok(seen().startsWith(`${plan.WAN_HOME_B}:`), 'outside again');
    },
    'a machine asleep answers nothing, and goes on where it stopped when it wakes': async () => {
        const held = net.start(plan.NS_A, process.execPath, [PROBE, 'held', '0.0.0.0', ECHO, OTHER_PORT, 5_000], { stdio: ['ignore', 'pipe', 'inherit'] });
        let said = '';
        held.stdout.on('data', (chunk) => { said += chunk; });
        const ended = new Promise((resolve) => { held.on('close', resolve); });
        await sleep(1_500);
        if (!inert) net.asleep('sleeps');
        await sleep(1_500);
        if (!inert) net.asleep('wakes');
        await ended;
        const { answered } = JSON.parse(said.trim().split('\n').at(-1));
        const silences = answered.slice(1).map((at, i) => at - answered[i]);
        assert.ok(Math.max(...silences) > 1_300, `silent while asleep: ${answered}`);
        assert.ok(answered.at(-1) > 3_500, `and heard again: ${answered}`);
    },
    'another interface brings an address and takes no traffic': () => {
        const local = () => net.run(plan.NS_A, 'ip', ['-4', 'route', 'get', ECHO]).out;
        const before = local();
        if (!inert) net.other('up');
        const addresses = net.run(plan.NS_A, 'ip', ['-4', 'addr']).out;
        const during = local();
        if (!inert) net.other('down');
        assert.ok(addresses.includes(`${plan.LAN_OTHER}.10/24`), addresses);
        assert.equal(during, before);
    },
};

net.up();
const echo = [443, OTHER_PORT].map((port) => net.start(plan.NS_NET, process.execPath, [PROBE, 'echo', ECHO, port], { stdio: 'inherit' }));
const coturn = net.start(plan.NS_NET, join(HERE, 'net/turn.sh'), [], { stdio: 'inherit' });
/** Whether `check` held; says so, or why not. */
async function holds(name, check) {
    home({});
    try {
        await check();
        console.log(`holds - ${name}`);
        return true;
    } catch (error) {
        console.log(`does not hold - ${name}\n    ${error.message}`);
        return false;
    }
}
let failed = 0;
try {
    await sleep(3_000);
    net.knobs(plan.NS_HOME_B, OPEN);
    for (const corp of [plan.NS_CORP_A, plan.NS_CORP_B]) net.knobs(corp, OPEN);
    for (const [name, check] of Object.entries(always)) if (!await holds(name, check)) failed += 1;
    for (const [name, check] of Object.entries(ofKnobs)) if (await holds(name, check) === inert) failed += 1;
} finally {
    for (const child of [...echo, coturn]) child.kill('SIGTERM');
    net.down();
}
console.log(failed === 0 ? `PASS (${mode})` : `FAIL (${mode}): ${failed} check(s) went the wrong way`);
process.exit(failed === 0 ? 0 : 1);
