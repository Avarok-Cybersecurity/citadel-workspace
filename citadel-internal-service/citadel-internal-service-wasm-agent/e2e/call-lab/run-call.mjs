// One call through the lab's network, and what each side missed of it. Prints a summary and writes
// <out>/result.json: arrivals in every second, the longest silence after each change, and what the
// agents said about the path. Exits 1 when no call came about, 2 when one is over its limits.
//
// Usage (root, Linux): PLAYWRIGHT_FROM=<package.json> node run-call.mjs <case> <a's kind> <b's kind> \
//   <a's build dir> <b's build dir> <server build dir> <out dir>
//   A build dir holds root/ (assemble.sh's output with call-page.js) and bin/ (the e2e examples).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pairOver, step } from '../drive.mjs';
import { CASES, ENDS } from './cases.mjs';
import { startEnd, startUntil } from './ends.mjs';
import { judge } from './limits.mjs';
import { HERE, net, plan, sleep } from './plan.mjs';
import { startMeter } from './meter.mjs';
import { awayAfter, delivery, perSecond } from './timeline.mjs';

const [caseName, kindA, kindB, buildA, buildB, buildServer, out] = process.argv.slice(2);
const what = CASES[caseName];
if (what === undefined) throw new Error(`no case ${caseName}; there are ${Object.keys(CASES).join(', ')}`);
if (!ENDS.includes(kindA) || !ENDS.includes(kindB) || !out) throw new Error('see the usage at the top of run-call.mjs');
/** Test bounds (PCND). */
const STEP_MS = 120_000;
/** How long the two may take to have a call; an app gives up sooner, and the time is printed. */
const CALL_OPENS_MS = 120_000;
/** A connection settles on its path before the call is placed, as between people who chatted first. */
const SETTLE_MS = 8_000;
/** The exit of a call that was made and measured, and missed more than limits.mjs allows. */
const OVER = 2;
const TURN_VALID_S = 3_600;
/** A frame sent this long before the end had its chance to arrive. */
const ARRIVES_MS = 2_000;

const build = (dir) => ({ root: join(dir, 'root'), bin: join(dir, 'bin') });
const turnConfig = () => `{ policy: 'fallback', expires_at: ${Math.floor(Date.now() / 1000) + TURN_VALID_S}n, ice_servers: [{
    urls: ['turn:${plan.STUN_1}:${plan.STUN_PORT}?transport=udp', 'turn:${plan.TURN_443}:443?transport=tcp'],
    username: '${plan.TURN_USER}', credential: '${plan.TURN_PASSWORD}' }] }`;

const starts = (end, peer) => end.page.evaluate(([cid, of, turn, ms]) => Promise.race([
    window.call.start(BigInt(cid), BigInt(of), (0, eval)(`(${turn})`)),
    new Promise((_, reject) => { setTimeout(() => reject(new Error(`no media session within ${ms} ms`)), ms); }),
]), [String(end.cid), String(peer.cid), turnConfig(), CALL_OPENS_MS]);

/** When a path of the pair's own, not the server's, carried `end`, in ms after `since`; `null` when none did in time. */
const pathOpens = (end, since) => end.page.waitForFunction(() => window.e2e.paths().some((path) => path !== 'server_relay'), undefined, { timeout: SETTLE_MS })
    .then(() => Date.now() - since, (error) => { if (error.name === 'TimeoutError') return null; throw error; });

/** What `listener` missed of what `speaker` sent, per change. */
function summary({ name: listener, ...report }, speaker, from, changes, end) {
    return Object.entries(report.heard).map(([track, arrivals]) => ({
        listener, track,
        ...delivery({ at: arrivals, number: report.heardNumber[track] }, speaker.sentAt[track], from, end - ARRIVES_MS),
        saidLeftOut: perSecond(speaker.leftOut[track], from, end),
        perSecond: perSecond(arrivals, from, end),
        away: changes.map((change, i) => ({ change: change.name, ...awayAfter(arrivals, change.madeAt, changes[i + 1]?.madeAt ?? end) })),
    }));
}

mkdirSync(out, { recursive: true });
const stops = [];
let code = 1;
try {
    net.up();
    net.knobs(plan.NS_HOME_A, what.home);
    net.knobs(plan.NS_HOME_B, CASES['steady-open'].home);
    for (const corp of [plan.NS_CORP_A, plan.NS_CORP_B]) net.knobs(corp, what.corp);
    const server = await startUntil('e2e server', join(out, 'server.log'), plan.NS_NET, join(build(buildServer).bin, 'e2e_server'),
        [`${plan.SERVER_TCP}:${plan.SERVER_PORT}`, `${plan.SERVER_WS}:${plan.SERVER_PORT}`, '--no-media-on-relay']);
    stops.push(() => server.removeAllListeners('exit').kill('SIGTERM'));
    const turn = await startUntil('relays ready', join(out, 'turn.log'), plan.NS_NET, join(HERE, 'net/turn.sh'), []);
    stops.push(() => turn.removeAllListeners('exit').kill('SIGTERM'));

    const a = await startEnd({ name: 'a', kind: kindA, ns: plan.NS_A, build: build(buildA), out });
    stops.push(a.stop);
    const b = await startEnd({ name: 'b', kind: kindB, ns: plan.NS_B, build: build(buildB), out });
    stops.push(b.stop);
    const connectAt = Date.now();
    const connected = await pairOver(a, b, { udpMode: 'Enabled', turn: turnConfig() }, STEP_MS);
    step('a', `path at connect: ${connected.path}, after ${Date.now() - connectAt} ms`);
    const settled = sleep(SETTLE_MS);
    const opened = await Promise.all([a, b].map((end) => pathOpens(end, connectAt)));
    const connectMs = opened.includes(null) ? null : Math.max(...opened);
    step('both', `a path of their own after ${connectMs} ms`);
    await settled;
    const placedAt = Date.now();
    await Promise.all([starts(a, b), starts(b, a)]);
    const from = Date.now();
    const stopMeter = startMeter(plan.NS_HOME_A);
    step('both', `in the call ${from - placedAt} ms after placing it`);
    writeFileSync(join(out, 'call-started'), `${from}\n`);

    const changes = [];
    for (const change of what.changes) {
        const latestIn = from + change.atS * 1_000 - Date.now();
        if (change.once === undefined) await sleep(latestIn);
        else {
            const { said: pattern, afterMs } = change.once;
            const said = await Promise.race([a, b].map((end) => end.says(pattern, latestIn)));
            step('both', said ? `said ${pattern}` : `did not say ${pattern}: the change comes without it`);
            if (said) await sleep(afterMs);
        }
        const madeAt = Date.now();
        change.make();
        changes.push({ name: change.name, madeAt });
        step('network', change.name);
    }
    await sleep(from + what.callS * 1_000 - Date.now());
    const end = Date.now();
    const wire = stopMeter().map(({ at, ...rest }) => ({ atS: (at - from) / 1_000, ...rest }));
    const ends = await Promise.all([a, b].map(async ({ name, page }) => ({
        name, ...(await page.evaluate(() => ({ ...window.call.end(), paths: window.e2e.paths() }))) })));
    const missed = ends.flatMap((report, i) => summary(report, ends[1 - i], from, changes, end));
    const said = ends.flatMap(({ name, events }) => events.map(({ at, what: w }) => ({ end: name, atS: (at - from) / 1_000, what: w }))).sort((x, y) => x.atS - y.atS);
    const result = { case: caseName, a: kindA, b: kindB, connectPath: connected.path, connectMs,
        opensMs: from - placedAt, changes: changes.map((c) => ({ ...c, atS: (c.madeAt - from) / 1_000 })), missed, said, wire,
        ends: ends.map(({ name, sent, refusals, lastRefusal, paths }) => ({ name, sent, refusals, lastRefusal, paths })) };
    writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 1));
    for (const { listener, track, perSecond: counts, away, sent, arrived, lost, delayMs, saidLeftOut } of missed) {
        console.log(`${listener} hears ${track}: ${counts.join(' ')}`);
        console.log(`  ${arrived} of ${sent} arrived, ${lost} lost, delay ms ${JSON.stringify(delayMs)}; the sender said it left some out: ${saidLeftOut.join(' ')}`);
        for (const { change, longestMs, startedMs, back } of away) console.log(`  after ${change}: away ${longestMs} ms from ${startedMs} ms${back ? '' : ', NOT BACK'}`);
    }
    for (const way of ['peer', 'relay', 'server']) for (const dir of ['out', 'in']) console.log(`a's router, kbit/s ${dir} ${way}: ${wire.map((s) => Math.round(s[way][dir] * 8 / 1_000)).join(' ')}`);
    for (const dir of ['up', 'down']) console.log(`a's line dropped ${dir}: ${wire.map((s) => s[dir]).join(' ')}`);
    for (const { end: who, atS, what: w } of said) console.log(`  ${atS.toFixed(1)}s ${who}: ${w}`);
    for (const { name, sent, refusals, lastRefusal, paths } of ends) console.log(`${name} sent ${JSON.stringify(sent)}, refused ${refusals} times (${lastRefusal}), paths ${paths}`);
    // What an end of an earlier version costs is measured, not judged.
    const over = buildA === buildB ? judge(result) : [];
    for (const finding of over) console.log(`OVER ITS LIMIT: ${finding}`);
    code = over.length === 0 ? 0 : OVER;
} catch (error) {
    console.log(`FAILED ${caseName} ${kindA}-${kindB}: ${error.message}`);
} finally {
    for (const stop of stops.reverse()) await Promise.resolve(stop()).catch((error) => console.log(`stopping: ${error.message}`));
    await sleep(1_000);
    net.down();
}
process.exit(code);
