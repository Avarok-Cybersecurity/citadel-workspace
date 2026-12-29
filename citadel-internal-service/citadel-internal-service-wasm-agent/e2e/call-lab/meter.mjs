// What crosses a's home router, by who it goes to: straight to the other home, to a relay, or to
// the server; and what its line dropped. The packets answer which way a call goes, whatever an
// agent says its route is. Linux, root.
import { net, plan } from './plan.mjs';

const EVERY_MS = 1_000;
/** The other ends a's router sees. A relayed call comes from, and goes to, a relay's address. */
const FAR = {
    peer: [plan.WAN_HOME_B],
    relay: [plan.STUN_1, plan.TURN_443],
    server: [plan.SERVER_TCP, plan.SERVER_WS],
};

/** Counts before the router's own rules and address changes, so nothing is counted twice. */
export const countingRules = (far) => Object.values(far).flat()
    .flatMap((ip) => [['-i', 'lan', '-d', ip], ['-i', 'wan', '-s', ip]]);

/** `iptables-save -c -t raw` as bytes sent to (`out`) and received from (`in`) each of `far`. */
export function countedBytes(saved, far) {
    const who = new Map(Object.entries(far).flatMap(([name, ips]) => ips.map((ip) => [ip, name])));
    const total = Object.fromEntries(Object.keys(far).map((name) => [name, { out: 0, in: 0 }]));
    for (const line of saved.split('\n')) {
        const rule = /^\[\d+:(\d+)\] -A PREROUTING -([sd]) ([\d.]+)\/32 /.exec(line);
        if (rule !== null && who.has(rule[3])) total[who.get(rule[3])][rule[2] === 'd' ? 'out' : 'in'] += Number(rule[1]);
    }
    return total;
}

/** Packets a line has dropped: a queue inside another reports its drops to it, so the most counts. */
export const droppedPackets = (qdiscs) => Math.max(...qdiscs.map(({ drops }) => drops));

const must = (router, command, args) => {
    const { code, out } = net.run(router, command, args);
    if (code !== 0) throw new Error(`${command} on ${router}: ${code}`);
    return out;
};

/** Counts at `router` from now until `stop`, which returns one entry a second. */
export function startMeter(router) {
    for (const rule of countingRules(FAR)) must(router, 'iptables', ['-t', 'raw', '-A', 'PREROUTING', ...rule]);
    const drops = (dev) => droppedPackets(JSON.parse(must(router, 'tc', ['-s', '-j', 'qdisc', 'show', 'dev', dev])));
    const read = () => ({ at: Date.now(), bytes: countedBytes(must(router, 'iptables-save', ['-c', '-t', 'raw']), FAR), up: drops('wan'), down: drops('lan') });
    const readings = [read()];
    const timer = setInterval(() => readings.push(read()), EVERY_MS);
    return () => {
        clearInterval(timer);
        return perReading(readings);
    };
}

/** What each reading added to the one before it. `up` and `down` are packets dropped each way. */
export function perReading(readings) {
    return readings.slice(1).map((now, i) => {
        const before = readings[i];
        const added = Object.entries(now.bytes).map(([who, { out, in: into }]) => [who, { out: out - before.bytes[who].out, in: into - before.bytes[who].in }]);
        return { at: now.at, ...Object.fromEntries(added), up: now.up - before.up, down: now.down - before.down };
    });
}
