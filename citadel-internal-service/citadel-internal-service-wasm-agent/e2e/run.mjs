// Two pages, each with its own in-page agent (a Worker), against examples/e2e_server.rs:
// register + connect both (C2S from inside the Worker), P2P register, P2P connect, a message
// each way, then the P2P path: `direct` once the page-held WebRTC bridge has punched through,
// or `server_relay` when there is none. Prints each step; exits non-zero on failure.
//
// Usage: PLAYWRIGHT_FROM=<a package.json beside node_modules/playwright> node run.mjs \
//   <page origin> <server: ip:port | wss://host:port/> <chromium|webkit> \
//   --webrtc page_host|none --expect direct|relay --certificate required|self_signed_accepted \
//   --stun <a:1,b:2,c:3> [--resolve <host>] [--trust-spki <base64 sha256 of the cert's SPKI>]
//   [--blackhole none|from-start|after-direct]  (default none: the page channels drop every send
//                           from the start, or once the path has gone direct)
//   [--ignore-tls-errors]  (WebKit has neither of the two above: this turns certificate checks off
//                           for the whole context, so a WebKit run proves the dial, not the check)
import { parseArgs } from 'node:util';
import { DIRECT_PATH, TENANT_HOST_SUFFIX, account, act, expect, openAgent, pair, playwrightFrom, step, waitFor as waitForWithin } from './drive.mjs';

const { positionals, values: opt } = parseArgs({
    allowPositionals: true,
    options: {
        webrtc: { type: 'string' }, expect: { type: 'string' }, certificate: { type: 'string' },
        stun: { type: 'string' }, resolve: { type: 'string' }, 'trust-spki': { type: 'string' },
        'ignore-tls-errors': { type: 'boolean' },
        blackhole: { type: 'string' },
    },
});
const [origin, server, engine] = positionals;
const oneOf = (name, allowed) => {
    if (!allowed.includes(opt[name])) throw new Error(`--${name} must be one of ${allowed.join(', ')} (got ${opt[name]})`);
    return opt[name];
};
if (!origin || !server || !engine || !process.env.PLAYWRIGHT_FROM || !opt.stun) throw new Error('see the usage at the top of run.mjs');
const webrtc = oneOf('webrtc', ['page_host', 'none']);
const expectPath = oneOf('expect', ['direct', 'relay']);
const certificate = oneOf('certificate', ['required', 'self_signed_accepted']);
opt.blackhole ??= 'none';
const blackhole = oneOf('blackhole', ['none', 'from-start', 'after-direct']);
if (blackhole === 'from-start' && expectPath !== 'relay') throw new Error('--blackhole from-start can only --expect relay');
if (blackhole === 'after-direct' && expectPath !== 'direct') throw new Error('--blackhole after-direct needs --expect direct first');
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a debug server on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
// How long the path may take to become direct, and how long a relayed one is watched.
const PATH_MS = 60_000;
// Memory holds no lock (so the wait is never reached), and the only agent's lease is claimed over
// a store memory never shares.
const AGENT = { stun_servers: opt.stun.split(','), backend: { kind: 'in_memory' }, server_certificate: certificate,
    store_lock_wait_ms: 1000, role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc, direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX };
const stamp = Date.now();
const waitFor = (page, kinds) => waitForWithin(page, kinds, STEP_MS);
const tryEval = (page, fn, arg) => page.evaluate(fn, arg);

async function message(fromPage, toPage, fromName, toName, fromCid, toCid, text) {
    const before = (await tryEval(toPage, () => window.e2e.kinds())).length;
    await act(fromPage, `() => ({ Message: { request_id: crypto.randomUUID(), cid: ${fromCid}n, peer_cid: ${toCid}n,
        message: Array.from(new TextEncoder().encode(${JSON.stringify(text)})), security_level: 'Standard' } })`);
    const got = await tryEval(toPage, ([n, ms]) => window.e2e.waitForNth('MessageNotification', n, ms).then((m) =>
        new TextDecoder().decode(Uint8Array.from(Object.values(m.MessageNotification.message)))), [before, STEP_MS]);
    if (got !== text) throw new Error(`${toName} received "${got}", expected "${text}"`);
    step(toName, `received "${got}" from ${fromName}`);
}

const pathsOf = (page) => tryEval(page, () => window.e2e.paths());
/** Until every page's latest reported path is `want`. */
async function awaitLatest(pages, want) {
    const deadline = Date.now() + PATH_MS;
    for (;;) {
        const paths = Object.fromEntries(await Promise.all(Object.entries(pages).map(async ([n, p]) => [n, await pathsOf(p)])));
        if (Object.values(paths).every((ps) => ps.at(-1) === want)) return paths;
        if (Date.now() > deadline) throw new Error(`the path never became ${want} within ${PATH_MS} ms: ${JSON.stringify(paths)}`);
        await new Promise((r) => setTimeout(r, 500));
    }
}
async function awaitPaths(pages, want) {
    const deadline = Date.now() + PATH_MS;
    for (;;) {
        const paths = Object.fromEntries(await Promise.all(Object.entries(pages).map(async ([n, p]) => [n, await pathsOf(p)])));
        const direct = Object.values(paths).every((ps) => ps.includes('direct'));
        const anyDirect = Object.values(paths).some((ps) => ps.includes('direct'));
        if (want === 'direct' && direct) return paths;
        if (want === 'relay' && anyDirect) throw new Error(`expected the relay, but a path went direct: ${JSON.stringify(paths)}`);
        if (Date.now() > deadline) {
            if (want === 'relay') return paths;
            throw new Error(`the P2P path never went direct within ${PATH_MS} ms; it stayed ${JSON.stringify(paths)}`);
        }
        await new Promise((r) => setTimeout(r, 500));
    }
}

const args = [];
if (engine === 'chromium' && opt.resolve) args.push(`--host-resolver-rules=MAP ${opt.resolve} 127.0.0.1`);
if (engine === 'chromium' && opt['trust-spki']) args.push(`--ignore-certificate-errors-spki-list=${opt['trust-spki']}`);
const browser = await playwright[engine].launch({ args });
let failed = false;
try {
    const context = await browser.newContext({ ignoreHTTPSErrors: opt['ignore-tls-errors'] === true });
    const pages = {};
    for (const name of ['alice', 'bob']) {
        pages[name] = (await openAgent(context, origin, name, AGENT, READY_MS)).page;
        if (blackhole === 'from-start') await tryEval(pages[name], () => window.e2e.blackhole(true));
    }
    step('both', `webrtc ${webrtc}, certificate ${certificate}`);
    if (blackhole === 'from-start') step('both', 'the page-held data channels drop every send from the start');
    const alice = await account(pages.alice, server, 'alice', `alice${stamp}`, null, STEP_MS);
    const bob = await account(pages.bob, server, 'bob', `bob${stamp}`, null, STEP_MS);
    const connected = await pair({ name: 'alice', page: pages.alice, cid: alice }, { name: 'bob', page: pages.bob, cid: bob }, STEP_MS);
    step('alice', `P2P path at connect: ${JSON.stringify(connected.path)}`);

    await message(pages.alice, pages.bob, 'alice', 'bob', alice, bob, 'hello from a worker agent');
    await message(pages.bob, pages.alice, 'bob', 'alice', bob, alice, 'and back');

    step('both', `expecting the path to be ${expectPath} (bounded at ${PATH_MS / 1000}s)`);
    const paths = await awaitPaths(pages, expectPath);
    step('both', `paths reported: ${JSON.stringify(paths)}`);

    const before = await tryEval(pages.bob, () => window.e2e.channelMessages());
    await message(pages.alice, pages.bob, 'alice', 'bob', alice, bob, `after the path settled (${expectPath})`);
    await message(pages.bob, pages.alice, 'bob', 'alice', bob, alice, 'and back again');
    for (const [name, page] of Object.entries(pages)) {
        step(name, `page-held data channel messages received: ${JSON.stringify(await tryEval(page, () => window.e2e.channelMessages()))}`);
    }
    const after = await tryEval(pages.bob, () => window.e2e.channelMessages());
    if (expectPath === 'direct' && after.reliable <= before.reliable) {
        throw new Error('the path reports direct, but no bytes crossed the page-held data channel');
    }
    if (expectPath === 'relay' && after.reliable !== 0) throw new Error('relay expected, yet a data channel carried bytes');

    if (blackhole === 'after-direct') {
        for (const page of Object.values(pages)) await tryEval(page, () => window.e2e.blackhole(true));
        step('both', 'the page-held data channels now drop every send; the channels stay open');
        await message(pages.alice, pages.bob, 'alice', 'bob', alice, bob, 'sent into the blackhole');
        await message(pages.bob, pages.alice, 'bob', 'alice', bob, alice, 'and back into it');
        step('both', `demoted: ${JSON.stringify(await awaitLatest(pages, 'server_relay'))}`);
        await message(pages.alice, pages.bob, 'alice', 'bob', alice, bob, 'after the demotion');
        await message(pages.bob, pages.alice, 'bob', 'alice', bob, alice, 'and back after it');
        for (const [name, page] of Object.entries(pages)) {
            const received = await tryEval(page, () => window.e2e.kinds().filter((k) => k === 'MessageNotification').length);
            if (received !== 4) throw new Error(`${name} holds ${received} messages, expected exactly 4 (none lost, none twice)`);
        }
    }
    step('both', `PASS: ${expectPath}${blackhole === 'none' ? '' : ` (blackhole ${blackhole})`}`);
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    await browser.close();
}
process.exit(failed ? 1 : 0);
