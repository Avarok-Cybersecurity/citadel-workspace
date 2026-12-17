// Agent to browser for an account the installed agent made (citadel-internal-service
// docs/AGENT-HANDOVER.md): every existing install is in this state. alice's page is bound to the
// installed agent from the start; bob's runs the in-page agent in memory, as a peer.
//
// 1. alice registers through the installed agent over TCP: her account names the server by its
//    TCP address, which a browser cannot dial. The server tells her client, at sign-in, the
//    WebSocket URL browsers reach it at, and her account keeps it.
// 2. She pairs with bob and they message. Her page keeps the in-page agent as a standby and
//    mirrors the installed agent into it; an install from before handover takes the lease first.
// 3. The installed agent is stopped. Once its lease lapses, the in-page agent takes over and signs
//    alice in from the mirrored records, with no password, at the advertised URL, and messaging
//    continues.
//
// Usage: PLAYWRIGHT_FROM=... node handover-back.mjs <origin> <tcp server> <ws server> <engine> <profile dir> <agent bin> <agent ws port> <agent dir> <continues|refused> [no-mirror]
// `refused` is for a server that names no browser URL (e2e_server --no-web-endpoint): at 3 the
// browser must refuse alice's session with the typed NoWebEndpoint reason, within the bound.
// A <ws server> of `-` is a server with no WebSocket at all (a native workspace server with no
// [web]): there is no browser peer, so bob, the pairing and the messages are skipped, and only
// `refused` makes sense.
// `no-mirror` is a negative control: the page never mirrors, so at 3 the browser holds nothing of
// alice's and `continues` must fail.
import { account, DIRECT_PATH, TENANT_HOST_SUFFIX, openAgent, openE2ePage, pair, playwrightFrom, step, stunServers } from './drive.mjs';
import { installedAgent, message, sessions, signedInAgain, until } from './handover-steps.mjs';

const [origin, tcpServer, wsServer, engine, profile, agentBin, agentPort, agentDir, outcome, control] = process.argv.slice(2);
const mirroring = control !== 'no-mirror';
const withPeer = wsServer !== '-';
if (!withPeer && outcome !== 'refused') throw new Error('a server with no WebSocket (<ws server> -) can only be refused');
if (!origin || !tcpServer || !wsServer || !engine || !profile || !agentBin || !agentPort || !agentDir || !['continues', 'refused'].includes(outcome)) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node handover-back.mjs <origin> <tcp server> <ws server> <engine> <profile> <agent bin> <agent ws port> <agent dir> <continues|refused>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
const RESUME_LIFETIME_S = 3_600;
const LOCK_WAIT_MS = 3_000;
const LEASE_TTL_MS = 8_000;
const MIRROR_MS = 2_000;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const context = await playwright[engine].launchPersistentContext(profile, { headless: true });
let mirror = null;
let failed = false;
try {
    await installed.start();
    step('installed agent', `started on ${installed.url}`);
    const page = await context.newPage();
    page.on('console', (m) => { if (/fatal|panic|error/i.test(m.text())) console.log(`  alice console: ${m.text().slice(0, 300)}`); });
    page.on('worker', (w) => w.on('console', (m) => { if (/ERROR|WARN|fatal|panic|Kept sessions/.test(m.text())) console.log(`  alice agent: ${m.text().slice(0, 300)}`); }));
    await openE2ePage(page, origin, 'alice');
    const store = await page.evaluate((n) => window.e2e.probe(n), `e2e-handover-back-${stamp}`);
    const agent = (backend) => ({ stun_servers: stunServers(), backend,
        server_certificate: 'self_signed_accepted', store_lock_wait_ms: LOCK_WAIT_MS, role: { kind: 'active', lease_ttl_ms: LEASE_TTL_MS },
        webrtc: 'none', direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX });
    await page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [installed.url, agent(store), READY_MS]);
    const alice = { name: 'alice', page };
    const bob = withPeer ? { name: 'bob', ...(await openAgent(context, origin, 'bob', agent({ kind: 'in_memory' }), READY_MS)) } : null;
    step('alice', `bound to the installed agent; standby store ${JSON.stringify(store)}`);

    // 1, 2
    alice.cid = await account(alice.page, tcpServer, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    if (bob) {
        bob.cid = await account(bob.page, wsServer, 'bob', `bob${stamp}`, null, STEP_MS);
        await pair(alice, bob, STEP_MS);
        await alice.page.evaluate(() => window.e2e.forget('PeerConnectSuccess'));
        await bob.page.evaluate(() => window.e2e.forget('PeerConnectNotification'));
    }
    await alice.page.evaluate(() => window.e2e.restartStandby());
    if (mirroring) {
        const lease = await alice.page.evaluate((t) => window.e2e.mirror(t).then((l) => `${l.holder}#${l.generation}`), LEASE_TTL_MS);
        step('alice', `mirrored into the standby: lease ${lease}`);
        if (!lease.startsWith('InstalledAgent')) throw new Error(`the installed agent does not hold the lease: ${lease}`);
        mirror = setInterval(() => { alice.page.evaluate((t) => window.e2e.mirror(t).then(() => 'ok'), LEASE_TTL_MS).catch(() => {}); }, MIRROR_MS);
    }
    await pause(2 * MIRROR_MS);

    // 3
    installed.stop();
    step('installed agent', 'stopped');
    if (mirror) clearInterval(mirror);
    mirror = null;
    await pause(LEASE_TTL_MS + 1_000);
    const took = await alice.page.evaluate(() => window.e2e.takeOver());
    if (took !== 'worker') throw new Error(`the in-page agent did not take over: ${took}`);
    if (outcome === 'continues') {
        await signedInAgain(alice, STEP_MS);
        await message(alice, bob, 'in the browser, after the installed agent died', STEP_MS);
    } else {
        await until('the browser refuses alice\'s session as no_web_endpoint', async () => {
            const answer = await sessions(alice.page, STEP_MS);
            const gone = answer.signed_out.find((s) => BigInt(s.cid) === alice.cid);
            if (gone && gone.reason_code !== 'no_web_endpoint') throw new Error(`refused for another reason: ${JSON.stringify(gone)}`);
            return gone !== undefined;
        }, STEP_MS);
    }
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    if (mirror) clearInterval(mirror);
    installed.stop();
    await context.close();
}
process.exit(failed ? 1 : 0);
