// The conversation of one person whose installed agent stops and comes back (citadel-internal-service
// docs/AGENT-HANDOVER.md, "Conversations"). alice's page starts on the installed agent; bob is a peer.
//
// 1. They talk while alice is on the installed agent.
// 2. The agent stops, a moment after the browser's last copy of the accounts, and the page goes on
//    with the in-page agent: it has none of that, and says where it is. They talk on,
//    and bob edits, reacts to and deletes messages from before.
// 3. The agent is back, the accounts move to it, then the conversation: all of it is there once,
//    with what bob changed, and still after the agent restarts.
// 4. The agent stops again, and the browser says again where the conversation is. alice clears it
//    there; with the agent back it is gone from that too. Then she deletes the account in the
//    browser, and the agent's disk has nothing of what was said in it.
//
// Usage: PLAYWRIGHT_FROM=... node history-handover.mjs <origin> <tcp server> <ws server> <engine> <agent bin> <agent ws port> <agent dir> <profile dir>
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { account, act, expect, openE2ePage, pair, playwrightFrom, step, waitFor } from './drive.mjs';
import { LEASE_TTL_MS, installedAgent, message, signedInAgain } from './handover-steps.mjs';
import { agentOver, check, forgetPairing, inPage } from './file-steps.mjs';
import { clears, conversation, deletes, edits, line, listedElsewhere, reacts, reads, says } from './history-steps.mjs';

const [origin, tcp, ws, engine, agentBin, agentPort, agentDir, profile] = process.argv.slice(2);
if (!origin || !tcp || !ws || !engine || !agentBin || !agentPort || !agentDir || !profile) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node history-handover.mjs <origin> <tcp server> <ws server> <engine> <agent bin> <agent ws port> <agent dir> <profile dir>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
const RESUME_LIFETIME_S = 3_600;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);
const context = await playwright[engine].launchPersistentContext(profile, { headless: true });

let failed = false;
try {
    await installed.start();
    const alice = { name: 'alice', page: await context.newPage() };
    await openE2ePage(alice.page, origin, 'alice');
    const store = await alice.page.evaluate((n) => window.e2e.probe(n), `e2e-history-${stamp}`);
    await alice.page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [installed.url, agentOver(store), READY_MS]);
    const bob = await inPage(context, origin, 'bob', `e2e-history-bob-${stamp}`, 'probe', READY_MS);
    alice.cid = await account(alice.page, tcp, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    bob.cid = await account(bob.page, ws, 'bob', `bob${stamp}`, null, STEP_MS);
    await pair(alice, bob, STEP_MS);
    await forgetPairing(alice, bob);

    await alice.page.evaluate(() => window.e2e.restartStandby());

    // `unseen` happens after the browser's last copy of the accounts: only the agent knows of it.
    const agentStops = async (unseen = async () => {}) => {
        await alice.page.evaluate((t) => window.e2e.mirror(t).then(() => null), LEASE_TTL_MS);
        await unseen();
        installed.stop();
        step('installed agent', 'stopped');
        await new Promise((r) => setTimeout(r, LEASE_TTL_MS + 1_000));
        const took = await alice.page.evaluate(() => window.e2e.takeOver());
        if (took !== 'worker') throw new Error(`the in-page agent did not take over: ${took}`);
        await signedInAgain(alice, STEP_MS);
    };
    const agentReturns = async () => {
        await installed.start();
        step('installed agent', 'back');
        await alice.page.evaluate(([u, t]) => window.e2e.handOver(u, t).then(() => null), [installed.url, LEASE_TTL_MS]);
    };
    const moves = async () => JSON.stringify(await alice.page.evaluate((t) => window.e2e.moveMessages(t), LEASE_TTL_MS));
    const alices = () => conversation(alice, bob, STEP_MS);

    await says(alice, bob, 'a1', STEP_MS);
    const edited = await says(bob, alice, 'b1', STEP_MS);
    const deleted = await says(bob, alice, 'b2', STEP_MS);
    const liked = await says(alice, bob, 'a2', STEP_MS);

    await agentStops(async () => {
        await says(alice, bob, 'a late', STEP_MS);
        await says(bob, alice, 'b late', STEP_MS);
    });
    const without = await alices();
    check('in the browser, of what was said before', `${line(without)}, ${without.earlier}`, ', WithInstalledAgent');
    check('listed as with the agent', String((await listedElsewhere(alice, STEP_MS)).includes(bob.cid)), 'true');
    await message(alice, bob, 'in the browser', STEP_MS);
    await edits(bob, alice, edited, 'b1 corrected', STEP_MS);
    await deletes(bob, alice, deleted, STEP_MS);
    await reacts(bob, alice, liked, '👍', STEP_MS);
    await says(alice, bob, 'a3', STEP_MS);
    await says(bob, alice, 'b3', STEP_MS);
    // The agent stopped as "b late" was seen: if its acknowledgement had not left, Bob sends it again
    // and the browser keeps it too. "with the agent", below, holds that it is there once.
    const here = line(await alices());
    check('in the browser', here.replace(/^b late \| /, ''), 'a3 | b3');
    await reads(alice, bob, STEP_MS);

    await agentReturns();
    await signedInAgain(alice, STEP_MS);
    await message(alice, bob, 'with the agent again', STEP_MS);
    await says(bob, alice, 'b4', STEP_MS);
    check('conversations moved', await moves(), '{"moved":1,"left":[]}');
    const whole = 'a1 | b1 corrected* | a2👍 | a late | b late | a3 | b3 | b4';
    const merged = await alices();
    check('with the agent', `${line(merged)}, ${merged.earlier}`, `${whole}, AllHere`);
    check('left in the browser', String(await alice.page.evaluate(() => window.e2e.keptConversations())), '0');
    check('asked to move again', await moves(), '{"moved":0,"left":[]}');

    await agentStops();
    await agentReturns();
    await signedInAgain(alice, STEP_MS);
    check('after the agent restarts', line(await alices()), whole);

    await agentStops();
    check('in the browser again', (await alices()).earlier, 'WithInstalledAgent');
    await clears(alice, bob, STEP_MS);
    check('cleared there', (await alices()).earlier, 'AllHere');
    await agentReturns();
    await signedInAgain(alice, STEP_MS);
    check('the clear moved', await moves(), '{"moved":1,"left":[]}');
    check('cleared with the agent', line(await alices()), '');
    await message(alice, bob, 'with the agent', STEP_MS);
    await says(bob, alice, 'b5', STEP_MS);
    check('said since', line(await alices()), 'b5');

    // The agent's own bucket is an account record store: two slot files, either of which may hold it.
    const bucket = join(agentDir, 'accounts/accounts/personal/0');
    const slots = () => ['ckv0', 'ckv1'].map((ext) => `${bucket}.${ext}`).filter((path) => existsSync(path));
    const onDisk = () => slots().some((path) => readFileSync(path).includes(`msgs_with_peer_${alice.cid}_with_`));
    check('on the agent\'s disk', String(onDisk()), 'true');
    await agentStops();
    await act(alice.page, `() => ({ Deregister: { request_id: crypto.randomUUID(), cid: ${alice.cid}n } })`);
    expect(await waitFor(alice.page, ['DeregisterSuccess', 'DeregisterFailure'], STEP_MS), 'DeregisterSuccess', 'alice', 'deletes her account');
    await agentReturns();
    check('on the agent\'s disk, the account deleted', String(onDisk()), 'false');
    step('all', 'PASS: a conversation across the handover');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    installed.stop();
    await context.close();
}
process.exit(failed ? 1 : 0);
