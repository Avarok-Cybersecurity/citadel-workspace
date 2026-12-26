// Browser to agent (citadel-internal-service docs/AGENT-HANDOVER.md). alice's page runs the
// in-page agent over a browser store; bob's runs one in memory, as a peer to message.
//
// 1. alice signs up in worker mode (the in-page agent records her server as the WebSocket URL it
//    dials), pairs with bob, and they message.
// 2. The installed agent starts. alice's page hands over to it (production
//    handOverToInstalledAgent): it signs her in from the handed-over resume credential, dialling
//    that URL, the page claims the session, and messaging continues. The in-page agent is now a
//    standby, and the page mirrors the installed agent into it.
// 3. While the installed agent's lease is unexpired, the in-page agent refuses to start as a
//    second writer.
// 4. The installed agent is stopped. Once its lease lapses, the in-page agent takes over and
//    signs alice in from the mirrored records, with no password, and messaging continues.
// 5. The installed agent restarts over its old directory. alice's page hands over again: the
//    browser's newer generation of her account wins over the one on the agent's disk.
//
// Usage: PLAYWRIGHT_FROM=... node handover.mjs <origin> <ws server> <engine> <profile dir> <agent bin> <agent ws port> <agent dir>
// (The mirror's negative control is handover-back.mjs's: here the browser already holds alice's
// records from step 1, so it continues at 4 with or without a mirror.)
import { account, DIRECT_PATH, TENANT_HOST_SUFFIX, openAgent, openE2ePage, pair, playwrightFrom, step, stunServers } from './drive.mjs';
import { installedAgent, message, signedInAgain } from './handover-steps.mjs';

const [origin, server, engine, profile, agentBin, agentPort, agentDir] = process.argv.slice(2);
if (!origin || !server || !engine || !profile || !agentBin || !agentPort || !agentDir) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node handover.mjs <origin> <ws server> <engine> <profile> <agent bin> <agent ws port> <agent dir>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
const RESUME_LIFETIME_S = 3_600;
const LOCK_WAIT_MS = 3_000;
// The installed agent's lease, renewed by a mirror every MIRROR_MS; it lapses LEASE_TTL_MS after
// the last one, which is how long the browser waits after the agent dies.
const LEASE_TTL_MS = 8_000;
const MIRROR_MS = 2_000;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);
const accountKey = (cid) => JSON.stringify({ Account: { cid: cid.toString() } });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const context = await playwright[engine].launchPersistentContext(profile, { headless: true });
let mirror = null;
let failed = false;
try {
    const probe = await context.newPage();
    await openE2ePage(probe, origin, 'alice probe');
    const store = await probe.evaluate((n) => window.e2e.probe(n), `e2e-handover-${stamp}`);
    await probe.close();
    const agent = (backend) => ({ stun_servers: stunServers(), backend,
        server_certificate: 'self_signed_accepted', store_lock_wait_ms: LOCK_WAIT_MS, role: { kind: 'active', lease_ttl_ms: LEASE_TTL_MS },
        webrtc: 'none', direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX });
    const alice = { name: 'alice', ...(await openAgent(context, origin, 'alice', agent(store), READY_MS)) };
    const bob = { name: 'bob', ...(await openAgent(context, origin, 'bob', agent({ kind: 'in_memory' }), READY_MS)) };
    step('alice', `store ${JSON.stringify(store)}`);

    // 1
    alice.cid = await account(alice.page, server, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    bob.cid = await account(bob.page, server, 'bob', `bob${stamp}`, null, STEP_MS);
    await pair(alice, bob, STEP_MS);
    await alice.page.evaluate(() => window.e2e.forget('PeerConnectSuccess'));
    await bob.page.evaluate(() => window.e2e.forget('PeerConnectNotification'));

    // 2
    await installed.start();
    step('installed agent', `started on ${installed.url}`);
    const lease = await alice.page.evaluate(([u, t]) => window.e2e.handOver(u, t).then(({ lease: l }) => `${l.holder}#${l.generation}`), [installed.url, LEASE_TTL_MS]);
    step('alice', `handed over: lease ${lease}`);
    if (!lease.startsWith('InstalledAgent')) throw new Error(`the installed agent does not hold the lease: ${lease}`);
    await signedInAgain(alice, STEP_MS);
    await message(alice, bob, 'through the installed agent', STEP_MS);
    mirror = setInterval(() => { alice.page.evaluate((t) => window.e2e.mirror(t).then(() => 'ok'), LEASE_TTL_MS).catch(() => {}); }, MIRROR_MS);
    await pause(2 * MIRROR_MS);

    // 3
    const refused = await alice.page.evaluate(() => window.e2e.takeOver());
    if (!refused.startsWith('lease_held')) throw new Error(`a second writer started beside the installed agent's lease: ${refused}`);
    step('alice', 'the in-page agent refused to start beside the installed agent\'s lease');
    await alice.page.evaluate(() => window.e2e.restartStandby());
    await alice.page.evaluate((u) => window.e2e.rebind(u), installed.url);

    // 4
    await pause(2 * MIRROR_MS);
    installed.stop();
    step('installed agent', 'stopped');
    if (mirror) clearInterval(mirror);
    await pause(LEASE_TTL_MS + 1_000);
    const took = await alice.page.evaluate(() => window.e2e.takeOver());
    if (took !== 'worker') throw new Error(`the in-page agent did not take over: ${took}`);
    await signedInAgain(alice, STEP_MS);
    await message(alice, bob, 'after the installed agent died', STEP_MS);
    const browserGenerations = await alice.page.evaluate(() => window.e2e.generations('client'));
    step('alice', `browser generation of her account: ${browserGenerations[accountKey(alice.cid)]}`);

    // 5
    await installed.start();
    step('installed agent', 'restarted over its old directory');
    const { written } = await alice.page.evaluate(([u, t]) => window.e2e.handOver(u, t), [installed.url, LEASE_TTL_MS]);
    const key = accountKey(alice.cid);
    if (!written.includes(key)) {
        throw new Error(`the agent kept its own copy of alice's account over the browser's newer ${browserGenerations[key]}: it took only ${written.join(', ')}`);
    }
    step('installed agent', `took the browser's newer generation of alice's account (${browserGenerations[key]}) over its own`);
    await signedInAgain(alice, STEP_MS);
    await message(alice, bob, 'after the agent came back', STEP_MS);
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    if (mirror) clearInterval(mirror);
    installed.stop();
    await context.close();
}
process.exit(failed ? 1 : 0);
