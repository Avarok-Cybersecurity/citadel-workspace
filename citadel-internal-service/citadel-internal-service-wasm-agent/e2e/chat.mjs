// A chat between two in-page agents, through the agent's own message layer. Each message must be
// reported to its sender as delivered, which is also told to the account's other devices: the
// agent has to outlive that, and hear the next message.
//
// Usage: PLAYWRIGHT_FROM=... node chat.mjs <origin> <ws server> <engine>
import { account, DIRECT_PATH, TENANT_HOST_SUFFIX, openAgent, pair, playwrightFrom, step, stunServers } from './drive.mjs';
import { says } from './chat-steps.mjs';

const [origin, ws, engine] = process.argv.slice(2);
if (!origin || !ws || !engine) throw new Error('usage: PLAYWRIGHT_FROM=... node chat.mjs <origin> <ws server> <engine>');
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 60_000;
const ROUNDS = 3;
const AGENT = { stun_servers: stunServers(), backend: { kind: 'in_memory' },
    server_certificate: 'self_signed_accepted', store_lock_wait_ms: 1_000, role: { kind: 'active', lease_ttl_ms: 15_000 },
    webrtc: 'none', direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX };
const stamp = Date.now();
const browser = await playwright[engine].launch({ headless: true });

let failed = false;
try {
    const context = await browser.newContext();
    const people = [];
    for (const name of ['alice', 'bob']) {
        const who = { name, ...(await openAgent(context, origin, name, AGENT, READY_MS)) };
        who.cid = await account(who.page, ws, name, `${name}${stamp}`, null, STEP_MS);
        people.push(who);
    }
    const [alice, bob] = people;
    await pair(alice, bob, STEP_MS);
    for (let n = 1; n <= ROUNDS; n += 1) {
        await says(alice, bob, `a${n}`, STEP_MS);
        await says(bob, alice, `b${n}`, STEP_MS);
    }
    step('all', 'PASS: each message was heard and reported as delivered');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    await browser.close();
}
process.exit(failed ? 1 : 0);
