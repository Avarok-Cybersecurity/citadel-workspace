// The files of one person whose installed agent stops and comes back (citadel-internal-service
// docs/AGENT-HANDOVER.md, "Files"). alice's page starts on the installed agent; bob is a peer.
//
// 1. alice receives photo.png on the installed agent, and bob stores an object with her.
// 2. The agent stops and the page goes on with the in-page agent: the first photo.png is said to
//    be with the agent, and another photo.png, a large file, an empty one and a second object
//    arrive in the browser.
// 3. The agent is back. The accounts move to it, then the files: none is left in the browser,
//    every entry opens its own file, and bob reads both objects back.
//
// Usage: PLAYWRIGHT_FROM=... node files-handover.mjs <origin> <tcp server> <ws server> <engine> <agent bin> <agent ws port> <agent dir> <profile dir>
import { account, openE2ePage, pair, playwrightFrom, step } from './drive.mjs';
import { installedAgent, message, signedInAgain } from './handover-steps.mjs';
import { agentOver, check, forgetPairing, inPage, matches, readBack, send, storeWith } from './file-steps.mjs';

const [origin, tcp, ws, engine, agentBin, agentPort, agentDir, profile] = process.argv.slice(2);
if (!origin || !tcp || !ws || !engine || !agentBin || !agentPort || !agentDir || !profile) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node files-handover.mjs <origin> <tcp server> <ws server> <engine> <agent bin> <agent ws port> <agent dir> <profile dir>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
const RESUME_LIFETIME_S = 3_600;
const LEASE_TTL_MS = 15_000; // `agentOver`'s own.
const LARGE = 10 * 1024 * 1024 + 17;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);
const context = await playwright[engine].launchPersistentContext(profile, { headless: true });

let failed = false;
try {
    await installed.start();
    const alice = { name: 'alice', page: await context.newPage() };
    await openE2ePage(alice.page, origin, 'alice');
    const store = await alice.page.evaluate((n) => window.e2e.probe(n), `e2e-files-handover-${stamp}`);
    await alice.page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [installed.url, agentOver(store), READY_MS]);
    const bob = await inPage(context, origin, 'bob', `e2e-files-handover-bob-${stamp}`, 'probe', READY_MS);
    alice.cid = await account(alice.page, tcp, 'alice', `alice${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    bob.cid = await account(bob.page, ws, 'bob', `bob${stamp}`, null, STEP_MS);
    await pair(alice, bob, STEP_MS);
    await forgetPairing(alice, bob);

    const files = [];
    const receives = async (name, seed, size) => {
        const got = await send(bob, alice, name, seed, size, STEP_MS);
        check(`alice receives ${name}, file ${seed}`, got.outcome);
        files.push({ ...got, name, seed, size });
    };
    const opens = ({ saved, id, seed, size }) => matches(alice, bob, saved, id, seed, size);

    await receives('photo.png', 1, 100);
    await storeWith(bob, alice, '/kept/first.bin', 11, LARGE, STEP_MS);

    await alice.page.evaluate(() => window.e2e.restartStandby());
    await alice.page.evaluate((t) => window.e2e.mirror(t).then(() => null), LEASE_TTL_MS);
    installed.stop();
    step('installed agent', 'stopped');
    await new Promise((r) => setTimeout(r, LEASE_TTL_MS + 1_000));
    const took = await alice.page.evaluate(() => window.e2e.takeOver());
    if (took !== 'worker') throw new Error(`the in-page agent did not take over: ${took}`);
    await signedInAgain(alice, STEP_MS);
    await message(alice, bob, 'in the browser', STEP_MS);
    check('the first photo.png, in the browser', await opens(files[0]), (o) => /with the Citadel Agent/.test(o));
    await receives('photo.png', 2, 200);
    await receives('large.bin', 3, LARGE);
    await receives('empty.txt', 4, 0);
    await storeWith(bob, alice, '/kept/second.bin', 12, LARGE, STEP_MS);
    for (const file of files.slice(1)) check(`${file.name}, file ${file.seed}, in the browser`, await opens(file));

    await installed.start();
    step('installed agent', 'back');
    await alice.page.evaluate(([u, t]) => window.e2e.handOver(u, t).then(() => null), [installed.url, LEASE_TTL_MS]);
    await signedInAgain(alice, STEP_MS);
    check('a file not yet moved', await opens(files[1]), (o) => /browser/.test(o));
    const move = await alice.page.evaluate((t) => window.e2e.moveFiles(t), LEASE_TTL_MS);
    check('files moved', JSON.stringify(move), '{"moved":4,"left":[]}');
    const left = (await alice.page.evaluate(() => window.files.kept())).filter((p) => /transfers\/|virtual\/|staged\//.test(p));
    check('files left in the browser', left.join(', '), '');
    for (const file of files) check(`${file.name}, file ${file.seed}, with the agent`, await opens(file));
    const again = await alice.page.evaluate((t) => window.e2e.moveFiles(t), LEASE_TTL_MS);
    check('asked to move again', JSON.stringify(again), '{"moved":0,"left":[]}');
    await message(alice, bob, 'with the agent', STEP_MS);
    check('bob reads back what he stored before', await readBack(bob, alice, '/kept/first.bin', 11, LARGE, STEP_MS));
    check('bob reads back what he stored in the browser', await readBack(bob, alice, '/kept/second.bin', 12, LARGE, STEP_MS));
    step('all', 'PASS: files across the handover');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    installed.stop();
    await context.close();
}
process.exit(failed ? 1 : 0);
