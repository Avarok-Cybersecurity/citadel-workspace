// What the E2E drivers (run.mjs, persist.mjs) share: acting on a page's agent and waiting for
// its answers. Requests are built in the page so u64 fields are real BigInts there.
import { createRequire } from 'node:module';

export function playwrightFrom(from) {
    if (!from) throw new Error('PLAYWRIGHT_FROM must name a package.json beside node_modules/playwright');
    return createRequire(from)('playwright');
}

export const SECURITY = {
    security_level: 'Standard',
    secrecy_mode: 'BestEffort',
    crypto_params: { encryption_algorithm: 'AES_GCM_256', kem_algorithm: 'MlKem768Fips203', sig_algorithm: 'None' },
    header_obfuscator_settings: 'Disabled',
};

// The thresholds the SDK calls conservative (DirectPathPolicy::CONSERVATIVE), set explicitly.
export const DIRECT_PATH = { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 };
// The agent requires one; every e2e server is reached by address, so production's is never dialled.
export const TENANT_HOST_SUFFIX = '.work.avarok.net';

// The STUN servers the pages' agents use: those ci.sh started (E2E_STUN_SERVERS, host:port,
// comma separated). Required, so a driver never asks a STUN server some other run left behind.
export function stunServers() {
    const list = (process.env.E2E_STUN_SERVERS ?? '').split(',').filter(Boolean);
    if (list.length === 0) throw new Error('E2E_STUN_SERVERS must name the STUN servers ci.sh started (host:port,...)');
    return list;
}

const t0 = Date.now();
export const step = (who, what) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${who}: ${what}`);
export const variant = (m) => Object.keys(m)[0];

export async function act(page, request) {
    await page.evaluate(([src]) => window.e2e.send((0, eval)(`(${src})`)()), [request]);
}

/** The first answer (already received or still to come) whose variant is in `kinds`. With
 * `requestId`, only the answer to that request: an answer of the same variant left from an earlier
 * request, or sent unasked, is not it. Without one (null), any answer of the variant will do. */
export async function waitFor(page, kinds, ms, requestId = null) {
    return page.evaluate(([k, t, id]) => window.e2e.waitFor(k, t, (m) => id === null || Object.values(m)[0].request_id === id)
        .then((m) => JSON.stringify(m, (_, v) => (typeof v === 'bigint' ? v.toString() : v))), [kinds, ms, requestId]).then(JSON.parse);
}

export function expect(m, ok, who, what) {
    if (variant(m) !== ok) throw new Error(`${who} ${what}: ${JSON.stringify(m)}`);
    step(who, `${what} -> ${ok}`);
    return m[ok];
}

// How long page.js may take to define window.e2e. It only links modules; it starts nothing,
// so a failure to define it inside this bound is a load error, not a slow machine.
export const PAGE_LOAD_MS = 30_000;

/**
 * Loads the E2E page and waits for its module to define window.e2e. If page.js failed to load or
 * threw (a missing named export is a link-time SyntaxError), this names the page's own errors
 * instead of leaving every later evaluate to fail reading `e2e` of undefined.
 */
export async function openE2ePage(page, origin, name) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console error: ${m.text()}`); });
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()} (${r.failure()?.errorText})`));
    await page.goto(`${origin}/e2e/index.html`);
    try {
        await page.waitForFunction(() => window.e2e !== undefined, null, { timeout: PAGE_LOAD_MS });
    } catch {
        const seen = errors.length ? errors.join('\n    ') : '(the page reported no error)';
        throw new Error(`${name}: window.e2e is undefined ${PAGE_LOAD_MS} ms after loading the E2E page, `
            + `so page.js failed to load or threw:\n    ${seen}`);
    }
}

/** Opens the E2E page and starts its agent; resolves to what `start` reports. */
export async function openAgent(context, origin, name, agent, readyMs) {
    const page = await context.newPage();
    page.on('console', (m) => { if (/fatal|panic|error|bridge/i.test(m.text())) console.log(`  ${name} console: ${m.text().slice(0, 300)}`); });
    page.on('worker', (w) => w.on('console', (m) => { if (/ERROR|WARN|fatal|panic|\[PeerPath\]|Kept sessions|bridge/.test(m.text())) console.log(`  ${name} agent: ${m.text().slice(0, 300)}`); }));
    await openE2ePage(page, origin, name);
    const started = await page.evaluate(([a, ms]) => window.e2e.start(a, ms), [agent, readyMs]);
    step(name, `agent: ${started}`);
    return { page, started };
}

/** Registers `username` and connects it; `resumeLifetimeS` asks for a resume credential. */
export async function account(page, server, name, username, resumeLifetimeS, ms) {
    await act(page, `() => ({ Register: { request_id: crypto.randomUUID(), server_addr: ${JSON.stringify(server)},
        full_name: ${JSON.stringify(name)}, username: ${JSON.stringify(username)},
        proposed_password: Array.from(new TextEncoder().encode('test12345')), connect_after_register: true,
        session_security_settings: ${JSON.stringify(SECURITY)}, server_password: null,
        resume_lifetime_s: ${resumeLifetimeS === null ? 'null' : resumeLifetimeS} } })`);
    expect(await waitFor(page, ['RegisterSuccess', 'RegisterFailure'], ms), 'RegisterSuccess', name, 'Register');
    const connected = expect(await waitFor(page, ['ConnectSuccess', 'ConnectFailure'], ms), 'ConnectSuccess', name, 'Connect');
    step(name, `cid ${connected.cid}, resume credential until ${connected.resume_valid_until_utc}`);
    return BigInt(connected.cid);
}

/** PeerRegister then PeerConnect, `from` asking and `to` accepting: messages only, no relay servers. */
export const pair = (from, to, ms) => pairOver(from, to, { udpMode: 'Disabled', turn: 'null' }, ms);

/**
 * As `pair`, on the connection a call needs: `udpMode` 'Enabled', and `turn` the PeerTurnConfig both
 * ends are given, as source text (its u64 is built in the page, like the requests').
 */
export async function pairOver(from, to, { udpMode, turn }, ms) {
    await act(from.page, `() => ({ PeerRegister: { request_id: crypto.randomUUID(), cid: ${from.cid}n, peer_cid: ${to.cid}n,
        session_security_settings: ${JSON.stringify(SECURITY)}, connect_after_register: false, peer_session_password: null } })`);
    expect(await waitFor(to.page, ['PeerRegisterNotification'], ms), 'PeerRegisterNotification', to.name, 'PeerRegister arrives');
    await act(to.page, `() => ({ PeerRegisterRespond: { request_id: crypto.randomUUID(), cid: ${to.cid}n, peer_cid: ${from.cid}n, accept: true } })`);
    expect(await waitFor(from.page, ['PeerRegisterSuccess', 'PeerRegisterFailure'], ms), 'PeerRegisterSuccess', from.name, 'PeerRegister');
    await act(from.page, `() => ({ PeerConnect: { request_id: crypto.randomUUID(), cid: ${from.cid}n, peer_cid: ${to.cid}n, udp_mode: '${udpMode}',
        session_security_settings: ${JSON.stringify(SECURITY)}, peer_session_password: null, turn: ${turn} } })`);
    expect(await waitFor(to.page, ['PeerConnectNotification'], ms), 'PeerConnectNotification', to.name, 'PeerConnect arrives');
    await act(to.page, `() => ({ PeerConnectAccept: { request_id: crypto.randomUUID(), cid: ${to.cid}n, peer_cid: ${from.cid}n, accept: true,
        udp_mode: '${udpMode}', session_security_settings: ${JSON.stringify(SECURITY)}, peer_session_password: null, turn: ${turn} } })`);
    return expect(await waitFor(from.page, ['PeerConnectSuccess', 'PeerConnectFailure'], ms), 'PeerConnectSuccess', from.name, 'PeerConnect');
}
