// A chat that goes from the installed agent to the browser's and back, where nothing hands it back
// but the page that finds the installed agent running (citadel-internal-service
// docs/AGENT-HANDOVER.md, "Coming back").
//
// 1. alice's page is on the installed agent; she and bob, a peer in another page, chat, and the
//    browser copies her account.
// 2. The installed agent is killed. The in-page agent takes over, and they chat on.
// 3. Her page is closed, and the installed agent is started again, on its own older store.
// 4. She opens a new page. It finds the installed agent, and first gives it what the browser did.
//    They chat on, both ways and in order: without that, the first thing she says is taken for one
//    bob had, and his waits for one that never comes.
//
// `turn` is how long the browser's agent has the account to itself: `short` (the chat alone, with a
// lease of a second and a half) or `long` (12 seconds more, so that every peer noticed the change).
// `BOB_AGENT=ws://...` has bob use a running agent instead (chat-steps.mjs).
//
// Usage: PLAYWRIGHT_FROM=... node chat-after-return.mjs <origin> <tcp server> <ws server> <engine> <profile dir> <agent bin> <agent ws port> <agent dir> <short|long>
import { account, openE2ePage, pair, playwrightFrom, step } from './drive.mjs';
import { installedAgent, reconnected, signedInAgain } from './handover-steps.mjs';
import { inPage, newest, openBob, says } from './chat-steps.mjs';

const [origin, tcp, ws, engine, profile, agentBin, agentPort, agentDir, turn] = process.argv.slice(2);
if (!['short', 'long'].includes(turn)) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node chat-after-return.mjs <origin> <tcp server> <ws server> <engine> <profile> <agent bin> <agent ws port> <agent dir> <short|long>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 60_000;
const RESUME_LIFETIME_S = 3_600;
const LEASE_TTL_MS = turn === 'short' ? 1_500 : 15_000;
const TO_ITSELF_MS = turn === 'short' ? 0 : 12_000;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);
const context = await playwright[engine].launchPersistentContext(profile, { headless: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function openAlice() {
    const page = await context.newPage();
    page.on('worker', (w) => w.on('console', (m) => { if (/fatal|panic/i.test(m.text())) console.log(`  alice agent: ${m.text().slice(0, 600)}`); }));
    await openE2ePage(page, origin, 'alice');
    return page;
}

let failed = false;
try {
    await installed.start();
    const alice = { name: 'alice', page: await openAlice() };
    const store = await alice.page.evaluate((n) => window.e2e.probe(n), `e2e-chat-return-${stamp}`);
    const agent = inPage(store, LEASE_TTL_MS);

    // 1
    const fresh = await alice.page.evaluate(([u, a, ms, t]) => window.e2e.comeBack(u, a, ms, t), [installed.url, agent, READY_MS, LEASE_TTL_MS]);
    if (fresh.everUsed || fresh.kind !== 'never-here') throw new Error(`a browser that never ran an agent has something to give: ${JSON.stringify(fresh)}`);
    const bob = await openBob(context, origin, inPage({ kind: 'in_memory' }, LEASE_TTL_MS), READY_MS);
    alice.cid = await account(alice.page, tcp, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    bob.cid = await account(bob.page, ws, 'bob', `bob${stamp}`, null, STEP_MS);
    await pair(alice, bob, STEP_MS);
    await alice.page.evaluate(() => window.e2e.forget('PeerConnectSuccess'));
    await bob.page.evaluate(() => window.e2e.forget('PeerConnectNotification'));
    await says(alice, bob, 'a1', STEP_MS);
    await says(bob, alice, 'b1', STEP_MS);
    await alice.page.evaluate((t) => window.e2e.mirror(t).then(() => null), LEASE_TTL_MS);

    // 2
    installed.stop();
    step('installed agent', 'stopped');
    await wait(LEASE_TTL_MS + 100);
    const took = await alice.page.evaluate(() => window.e2e.takeOver());
    if (took !== 'worker') throw new Error(`the in-page agent did not take over: ${took}`);
    await signedInAgain(alice, STEP_MS);
    await reconnected(alice, bob, STEP_MS);
    for (const n of [2, 3]) {
        await says(alice, bob, `a${n}`, STEP_MS);
        await says(bob, alice, `b${n}`, STEP_MS);
    }
    await wait(TO_ITSELF_MS);

    // 3
    await alice.page.close();
    await installed.start();
    step('installed agent', 'started again');

    // 4
    alice.page = await openAlice();
    const back = await alice.page.evaluate(([u, a, ms, t]) => window.e2e.comeBack(u, a, ms, t), [installed.url, agent, READY_MS, LEASE_TTL_MS]);
    step('alice', `a new page on the installed agent: ${JSON.stringify(back)}`);
    if (!back.everUsed || back.kind !== 'given-back') throw new Error('the browser gave nothing back');
    await signedInAgain(alice, STEP_MS);
    await reconnected(alice, bob, STEP_MS);
    // The browser's agent had 2 and 3 to itself.
    const { left } = await alice.page.evaluate((t) => window.e2e.moveMessages(t), LEASE_TTL_MS);
    if (left.length > 0) throw new Error(`conversations left in the browser: ${JSON.stringify(left)}`);
    for (const n of [4, 5]) {
        await says(alice, bob, `a${n}`, STEP_MS);
        await says(bob, alice, `b${n}`, STEP_MS);
    }
    const turns = (...ns) => ns.flatMap((n) => [`a${n}`, `b${n}`]);
    await shows(bob, alice, turns(1, 2, 3, 4, 5));
    await shows(alice, bob, turns(1, 2, 3, 4, 5));
    step('all', 'PASS: the chat went there and back, each message once and in order');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    installed.stop();
    await context.close();
}
process.exit(failed ? 1 : 0);

/** The whole conversation as `who` sees it: nothing missing, doubled or out of order. */
async function shows(who, peer, wanted) {
    const seen = (await newest(who, peer, STEP_MS)).map((m) => m.content);
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) throw new Error(`${who.name} sees ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
}
