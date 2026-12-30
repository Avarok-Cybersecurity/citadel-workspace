// The lab's network as its shell scripts know it (net/plan.env), and how to act on it. Linux, root.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));

/** KEY=VALUE lines; a comment or an empty line is skipped, anything else is an error. */
export function parsePlan(text) {
    const lines = text.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
    return Object.fromEntries(lines.map((line) => {
        const pair = /^([A-Z][A-Z0-9_]*)=(\S+)$/.exec(line);
        if (pair === null) throw new Error(`plan.env: not KEY=VALUE: ${line}`);
        return [pair[1], pair[2]];
    }));
}

export const plan = parsePlan(readFileSync(join(HERE, 'net/plan.env'), 'utf8'));

/** A network that does nothing to its packets. */
export const OPEN = Object.freeze({ LOSS_PCT: 0, RATE_KBIT: 0, DELAY_MS: 0, JITTER_MS: 0, MTU: 1500, UDP: 'on', ONLY_TCP_443: 0 });

const script = (name, args) => execFileSync(join(HERE, 'net', name), args.map(String), { stdio: ['ignore', 'inherit', 'inherit'] });

export const net = {
    up: () => script('up.sh', []),
    down: () => script('down.sh', []),
    /** Every condition of `router` (a namespace), replacing what it had. */
    knobs: (router, set) => script('knobs.sh', [router, ...Object.entries(set).map(([k, v]) => `${k}=${v}`)]),
    /** `who` is the machine, 'a' or 'b'. */
    vpnOn: (who, mtu) => script('vpn.sh', [who, 'on', mtu]),
    vpnOff: (who) => script('vpn.sh', [who, 'off']),
    /** a's interface that has nothing to do with the call: 'up' or 'down'. */
    other: (state) => script('other.sh', [state]),
    /** Machine a 'sleeps' or 'wakes'. */
    asleep: (state) => script('sleep.sh', [state]),
    /** `command` on machine `ns`; its exit code and output, whatever they are. */
    run(ns, command, args) {
        try {
            return { code: 0, out: execFileSync('ip', ['netns', 'exec', ns, command, ...args.map(String)], { encoding: 'utf8' }) };
        } catch (error) {
            if (typeof error.status !== 'number') throw error;
            return { code: error.status, out: error.stdout };
        }
    },
    /** `command` on machine `ns`, left running. */
    start: (ns, command, args, options) => spawn('ip', ['netns', 'exec', ns, command, ...args.map(String)], options),
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
