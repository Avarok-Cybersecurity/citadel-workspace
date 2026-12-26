#!/usr/bin/env node
/**
 * What the relays carry for real people while the VPN proof is a guest beside them, and whether
 * the proof is being felt: a baseline before anything is installed, and each later probe judged
 * against it.
 *
 *   node vpn-proof-load.mjs round <rounds.jsonl> <probe output> <load of a host>...   note one round
 *   node vpn-proof-load.mjs baseline <rounds.jsonl> <baseline.json>                   and sum them up
 *   node vpn-proof-load.mjs degraded <baseline.json> <probe output>                   exit 1 past a limit
 *   node vpn-proof-load.mjs quiet <load of a host>...                                 exit 0 only if no call is on
 *
 * A host's load is what vpn-proof-lib.sh `loads` writes: the relay ports open and the bytes its uplink carried, twice.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { VPN_PROOF } from "./limits.mjs";

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** The middle allocation and relay times of one probe of every server, both families. */
export function probeTimes(text) {
  const steps = [...text.matchAll(/allocated in (\d+) ms, relayed in (\d+) ms/g)];
  if (steps.length === 0) throw new Error("the probe's output holds no times");
  return { allocateMs: median(steps.map((m) => Number(m[1]))), relayMs: median(steps.map((m) => Number(m[2]))) };
}

/**
 * `{allocations, mbps}` of a host. Every UDP port from 49152 up is coturn's (server/sysctl.conf
 * keeps the rest of the host below), one to an allocation; one open at both readings is a call,
 * and not a probe, which is over in a moment.
 */
export function hostLoad(text) {
  const parts = text.split(/^===$/m);
  if (parts.length !== 2) throw new Error("not two readings of a host's load");
  const read = (part) => {
    const uplink = part.match(/^uplink (\d+) (\d+)$/m);
    if (!uplink) throw new Error("no uplink bytes in a host's load");
    const relays = new Set();
    for (const [, local, port] of part.matchAll(/^udp (\S+):(\d+)$/gm)) if (Number(port) >= 49152) relays.add(`${local}:${port}`);
    return { bytes: Number(uplink[1]) + Number(uplink[2]), relays };
  };
  const [a, b] = parts.map(read);
  return { allocations: [...a.relays].filter((r) => b.relays.has(r)).length, mbps: ((b.bytes - a.bytes) * 8) / 1e6 / VPN_PROOF.load.sampleSeconds };
}

/** The most a probe's middle time may be: the worst the baseline saw, or this far above its median. */
export function limitOf(values) {
  const { timesMedian, plusMs } = VPN_PROOF.load;
  const m = median(values);
  return Math.max(...values, m * timesMedian, m + plusMs);
}

/** `rounds` ([{at, allocateMs, relayMs, allocations, mbps}]) as the baseline later probes are held to. */
export function baselineOf(rounds) {
  const { minSeconds, minRounds } = VPN_PROOF.load;
  const seconds = rounds.length ? (rounds.at(-1).at - rounds[0].at) / 1000 : 0;
  if (rounds.length < minRounds || seconds < minSeconds) throw new Error(`a baseline is ${minRounds} rounds over ${minSeconds} s at least, not ${rounds.length} over ${Math.round(seconds)} s`);
  const of = (key) => rounds.map((r) => r[key]);
  return {
    rounds: rounds.length, seconds: Math.round(seconds),
    allocations: Math.max(...of("allocations")), mbps: Math.max(...of("mbps")),
    allocateMs: { median: median(of("allocateMs")), limit: limitOf(of("allocateMs")) },
    relayMs: { median: median(of("relayMs")), limit: limitOf(of("relayMs")) },
  };
}

/** What of `times` is past its limit, as one line each. */
export const degraded = (baseline, times) =>
  ["allocateMs", "relayMs"].filter((k) => !(times[k] <= baseline[k].limit)).map((k) => `${k} is ${times[k]} ms, over its limit of ${Math.round(baseline[k].limit)} (baseline median ${baseline[k].median})`);

const read = (path) => readFileSync(path, "utf8");
const COMMANDS = {
  round([rounds, probe, ...loads]) {
    const hosts = loads.map((l) => hostLoad(read(l)));
    const sum = (key) => hosts.reduce((n, h) => n + h[key], 0);
    const round = { at: Date.now(), ...probeTimes(read(probe)), allocations: sum("allocations"), mbps: Number(sum("mbps").toFixed(2)) };
    appendFileSync(rounds, `${JSON.stringify(round)}\n`);
    console.log(`allocated in ${round.allocateMs} ms, relayed in ${round.relayMs} ms, ${round.allocations} call allocation(s), ${round.mbps} Mbit/s`);
  },
  baseline([rounds, out]) {
    const baseline = baselineOf(read(rounds).trim().split("\n").map((l) => JSON.parse(l)));
    writeFileSync(out, `${JSON.stringify(baseline)}\n`);
    console.log(JSON.stringify(baseline));
  },
  degraded([baseline, probe]) {
    const why = degraded(JSON.parse(read(baseline)), probeTimes(read(probe)));
    if (why.length) { console.log(why.join("; ")); process.exitCode = 1; }
  },
  quiet(loads) {
    const calls = loads.reduce((n, l) => n + hostLoad(read(l)).allocations, 0);
    console.log(`${calls} call allocation(s) on the relays now`);
    process.exitCode = calls === 0 ? 0 : 1;
  },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(COMMANDS, name ?? "") || args.length < (name === "round" ? 3 : name === "quiet" ? 1 : 2)) throw new Error("usage: vpn-proof-load.mjs round|baseline|degraded|quiet (see the file's head)");
  COMMANDS[name](args);
}
