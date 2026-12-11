// A chat whose agent dies right after messages the browser's copy of the account does not know of
// (citadel-internal-service docs/AGENT-HANDOVER.md, "After the last copy").
//
// 1. alice's page is on the installed agent; she and bob, a peer in another page, chat.
// 2. The browser copies her account for the last time. They say one more thing each, and the
//    installed agent is killed.
// 3. The in-page agent takes over. They chat on, both ways: without the word a takeover leaves,
//    her first message is taken for one bob had, and his waits for one that never comes. Each
//    message must also be reported as delivered, which tells alice's other devices: the in-page
//    agent must outlive that.
//
// Usage: PLAYWRIGHT_FROM=... node chat-after-takeover.mjs <origin> <tcp server> <ws server> <engine> <profile dir> <agent bin> <agent ws port> <agent dir>
import { account, DIRECT_PATH, openAgent, openE2ePage, pair, playwrightFrom, step } from './drive.mjs';
import { installedAgent, message, signedInAgain } from './handover-steps.mjs';
import { says } from './chat-steps.mjs';

const [origin, tcp, ws, engine, profile, agentBin, agentPort, agentDir] = process.argv.slice(2);
if (!origin || !tcp || !ws || !engine || !profile || !agentBin || !agentPort || !agentDir) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node chat-after-takeover.mjs <origin> <tcp server> <ws server> <engine> <profile> <agent bin> <agent ws port> <agent dir>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 60_000;
const RESUME_LIFETIME_S = 3_600;
const LEASE_TTL_MS = 15_000;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);
const context = await playwright[engine].launchPersistentContext(profile, { headless: true });

let failed = false;
try {
    await installed.start();
    const page = await context.newPage();
    page.on('worker', (w) => w.on('console', (m) => { if (/fatal|panic/i.test(m.text())) console.log(`  alice agent: ${m.text().slice(0, 600)}`); }));
    await openE2ePage(page, origin, 'alice');
    const store = await page.evaluate((n) => window.e2e.probe(n), `e2e-chat-takeover-${stamp}`);
    const agent = (backend) => ({ stun_servers: ['127.0.0.1:25530', '127.0.0.1:25531', '127.0.0.1:25532'], backend,
        server_certificate: 'self_signed_accepted', store_lock_wait_ms: 3_000, role: { kind: 'active', lease_ttl_ms: LEASE_TTL_MS },
        webrtc: 'none', direct_path: DIRECT_PATH });
    await page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [installed.url, agent(store), READY_MS]);
    const alice = { name: 'alice', page };
    const bob = { name: 'bob', ...(await openAgent(context, origin, 'bob', agent({ kind: 'in_memory' }), READY_MS)) };

    // 1
    alice.cid = await account(alice.page, tcp, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    bob.cid = await account(bob.page, ws, 'bob', `bob${stamp}`, null, STEP_MS);
    await pair(alice, bob, STEP_MS);
    await alice.page.evaluate(() => window.e2e.forget('PeerConnectSuccess'));
    await bob.page.evaluate(() => window.e2e.forget('PeerConnectNotification'));
    await alice.page.evaluate(() => window.e2e.restartStandby());
    await says(alice, bob, 'a1', STEP_MS);
    await says(bob, alice, 'b1', STEP_MS);

    // 2
    await alice.page.evaluate((t) => window.e2e.mirror(t).then(() => null), LEASE_TTL_MS);
    step('alice', 'copied into the browser for the last time');
    await says(alice, bob, 'a2, unseen by the browser', STEP_MS);
    await says(bob, alice, 'b2, unseen by the browser', STEP_MS);
    installed.stop();
    step('installed agent', 'stopped');

    // 3
    await new Promise((r) => setTimeout(r, LEASE_TTL_MS + 1_000));
    const took = await alice.page.evaluate(() => window.e2e.takeOver());
    if (took !== 'worker') throw new Error(`the in-page agent did not take over: ${took}`);
    await signedInAgain(alice, STEP_MS);
    await message(alice, bob, 'in the browser', STEP_MS);
    for (const n of [3, 4]) {
        await says(alice, bob, `a${n}`, STEP_MS);
        await says(bob, alice, `b${n}`, STEP_MS);
    }
    step('all', 'PASS: the chat goes on both ways');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    installed.stop();
    await context.close();
}
process.exit(failed ? 1 : 0);
