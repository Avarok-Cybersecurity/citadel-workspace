// The in-page agent keeps what a desktop agent keeps on disk (docs/IN-PAGE-AGENT.md, "Storage").
// In one browser profile, alice and bob each run an agent over their own browser store:
//
// 1. Both register (asking for a resume credential), pair, and alice sends bob a message.
// 2. bob's tab is closed, which ends his agent; alice sends a second message while he is away.
// 3. bob's tab is opened again. His agent signs his session in again from the store, with no
//    password; the page claims it, reads the first message from his stored conversation, and
//    receives the one sent while he was away.
// 4. A second tab over bob's store starts no second agent.
// 5. bob's tab is reloaded: the new agent takes the store as the old one lets it go, and his
//    session is back again.
//
// Usage: PLAYWRIGHT_FROM=... node persist.mjs <origin> <server> <engine> <profile dir> <store: probe|indexeddb|memory>
// `indexeddb` skips the probe for the fallback store. `memory` is the negative control: the same steps over an agent that keeps nothing fail at 3.
import { account, act, expect, openAgent, openE2ePage, pair, playwrightFrom, step, waitFor, DIRECT_PATH, TENANT_HOST_SUFFIX, stunServers } from './drive.mjs';

const [origin, server, engine, profile, store] = process.argv.slice(2);
if (!origin || !server || !engine || !profile || !['probe', 'indexeddb', 'memory'].includes(store)) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node persist.mjs <origin> <server> <engine> <profile dir> <probe|indexeddb|memory>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release agent on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
const RESUME_LIFETIME_S = 3_600;
// A tab being reloaded lets its store go as its worker ends; a held store is refused after this.
const LOCK_WAIT_MS = 3_000;
// No installed agent runs here, so no lease is ever held against this one.
const LEASE_TTL_MS = 15_000;
const stamp = Date.now();

const agentOver = async (page, name) => ({
    stun_servers: stunServers(),
    backend: {
        memory: { kind: 'in_memory' },
        indexeddb: { kind: 'indexeddb', database: name },
        probe: await page.evaluate((n) => window.e2e.probe(n), name),
    }[store],
    server_certificate: 'self_signed_accepted',
    store_lock_wait_ms: LOCK_WAIT_MS,
    role: { kind: 'active', lease_ttl_ms: LEASE_TTL_MS },
    // What persists is the relay's concern; the direct path is run.mjs's.
    webrtc: 'none',
    direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX,
});

/** Opens a tab labelled `name` and starts its agent over `owner`'s store. */
async function tab(context, name, owner = name) {
    const probe = await context.newPage();
    await openE2ePage(probe, origin, `${name} probe`);
    const agent = await agentOver(probe, `e2e-${owner}-${stamp}`);
    await probe.close();
    step(name, `store ${JSON.stringify(agent.backend)}`);
    return openAgent(context, origin, name, agent, READY_MS);
}

async function send(from, to, text) {
    await act(from.page, `() => ({ ConversationSend: { request_id: crypto.randomUUID(), cid: ${from.cid}n, peer_cid: ${to.cid}n,
        content: ${JSON.stringify(text)}, message_type: 'text', reply_to: null, mentions: null, attachments: null,
        document_id: null, document_title: null, security_level: 'Standard' } })`);
    step(from.name, `sent "${text}"`);
}

/** The texts of `who`'s newest page of the conversation with `peer`. */
async function stored(who, peer) {
    await act(who.page, `() => ({ ConversationPage: { request_id: crypto.randomUUID(), cid: ${who.cid}n, peer_cid: ${peer.cid}n, page: null } })`);
    const answer = expect(await waitFor(who.page, ['ConversationPageResponse', 'ConversationFailure'], STEP_MS), 'ConversationPageResponse', who.name, 'ConversationPage');
    await who.page.evaluate(() => window.e2e.forget('ConversationPageResponse'));
    return JSON.stringify(answer.page ?? {});
}

async function until(what, check) {
    const deadline = Date.now() + STEP_MS;
    for (;;) {
        if (await check()) return step('check', what);
        if (Date.now() > deadline) throw new Error(`not within ${STEP_MS} ms: ${what}`);
        await new Promise((r) => setTimeout(r, 1_000));
    }
}

/** Waits for `who`'s agent to sign the kept session in again, then claims it for the page. */
async function signedInAgain(who) {
    await until(`${who.name}'s agent signed his session in again, with no password`, async () => {
        await act(who.page, `() => ({ GetSessions: { request_id: crypto.randomUUID() } })`);
        const sessions = (await waitFor(who.page, ['GetSessionsResponse'], STEP_MS)).GetSessionsResponse;
        await who.page.evaluate(() => window.e2e.forget('GetSessionsResponse'));
        return sessions.sessions.some((s) => BigInt(s.cid) === who.cid);
    });
    await act(who.page, `() => ({ ConnectionManagement: { request_id: crypto.randomUUID(),
        management_command: { ClaimSession: { session_cid: ${who.cid}n, only_if_orphaned: true } } } })`);
    expect(await waitFor(who.page, ['ConnectionManagementSuccess', 'ConnectionManagementFailure'], STEP_MS), 'ConnectionManagementSuccess', who.name, 'ClaimSession');
}

const context = await playwright[engine].launchPersistentContext(profile, { headless: true });
let failed = false;
try {
    const alice = { name: 'alice', ...(await tab(context, 'alice')) };
    let bob = { name: 'bob', ...(await tab(context, 'bob')) };
    alice.cid = await account(alice.page, server, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    bob.cid = await account(bob.page, server, 'bob', `bob${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    await pair(alice, bob, STEP_MS);
    await send(alice, bob, 'before the reload');
    await until('bob stored the first message', async () => (await stored(bob, alice)).includes('before the reload'));

    await bob.page.close();
    step('bob', 'tab closed: his agent has ended');
    await send(alice, bob, 'while you were away');

    bob = { name: 'bob', cid: bob.cid, ...(await tab(context, 'bob')) };
    await signedInAgain(bob);
    const before = await stored(bob, alice);
    if (!before.includes('before the reload')) throw new Error(`bob's stored conversation lost the first message: ${before}`);
    step('bob', 'the first message is still in his conversation');
    await until('the message sent while bob was away reached him', async () => (await stored(bob, alice)).includes('while you were away'));

    const second = await tab(context, 'bob (second tab)', 'bob');
    if (!String(second.started).startsWith('store_held')) throw new Error(`a second tab started a second agent over bob's store: ${second.started}`);
    step('bob', 'a second tab over his store started no second agent');

    const agent = await bob.page.evaluate(() => window.e2e.agent);
    await bob.page.reload();
    const restarted = await bob.page.evaluate(([a, ms]) => window.e2e.start(a, ms), [agent, READY_MS]);
    if (restarted !== 'worker') throw new Error(`bob's reloaded tab started no agent: ${restarted}`);
    step('bob', 'tab reloaded: a new agent took his store');
    await signedInAgain(bob);
    step('persistence', await bob.page.evaluate(() => window.e2e.persistence()));
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    await context.close();
}
process.exit(failed ? 1 : 0);
