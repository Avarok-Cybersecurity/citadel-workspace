// Files between an installed agent and in-page agents, both ways, and between two in-page agents
// (docs/IN-PAGE-AGENT.md, "Files"). alice's page is on the installed agent; bob's runs the in-page
// agent over the store this browser gives (its private file system, in a profile on disk), and
// carol's over IndexedDB, what a browser without one falls back to. Each transfer is a staged chat
// file, offered, accepted and read back chunk by chunk, as the UI does, compared byte for byte.
//
// Then, over both browser stores: an empty file; two files of one name; a file there is no room
// for (Chromium, which can be told how much room there is); and a deleted account, which leaves
// no file behind, not even one still being staged.
//
// Usage: PLAYWRIGHT_FROM=... node files.mjs <origin> <tcp server> <ws server> <engine> <agent bin> <agent ws port> <agent dir> <profile dir>
import { account, act, openE2ePage, pair, playwrightFrom, step, waitFor } from './drive.mjs';
import { installedAgent } from './handover-steps.mjs';
import { agentOver, check, forgetPairing, inPage, matches, send } from './file-steps.mjs';

const [origin, tcp, ws, engine, agentBin, agentPort, agentDir, profile] = process.argv.slice(2);
if (!origin || !tcp || !ws || !engine || !agentBin || !agentPort || !agentDir || !profile) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node files.mjs <origin> <tcp server> <ws server> <engine> <agent bin> <agent ws port> <agent dir> <profile dir>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): generous for a release build on a loaded machine.
const READY_MS = 60_000;
const STEP_MS = 90_000;
// Over three SDK groups (3 MiB each), so order and group boundaries are exercised.
const SIZE = 10 * 1024 * 1024 + 17;
const stamp = Date.now();
const installed = installedAgent(agentBin, agentPort, origin, agentDir);

/** Both files of one name are kept, each read back by its own transfer. */
async function sameName(from, to) {
    const first = await send(from, to, 'photo.png', 5, 100, STEP_MS);
    const second = await send(from, to, 'photo.png', 6, 200, STEP_MS);
    check(`${to.name} keeps the second photo.png as`, second.saved.split('/').pop(), 'photo (1).png');
    check('the second', second.outcome);
    check('the first, after the second', await matches(to, from, first.saved, first.id, 5, 100));
    check('the first file asked for as the second', await matches(to, from, first.saved, second.id, 5, 100), (o) => /changed/.test(o));
}

/** Refused before it is sent, in words. */
async function noRoom(browser, from, to) {
    if (engine !== 'chromium') return step('check', `${engine} cannot be told how much room there is: skipped`);
    const used = await to.page.evaluate(() => navigator.storage.estimate().then((e) => e.usage));
    const cdp = await browser.newCDPSession(to.page);
    await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: used + 4 * 1024 * 1024 });
    await to.page.evaluate(() => window.e2e.forget('FileTransferStatusNotification'));
    const refused = to.page.evaluate((ms) => window.e2e.waitFor(['FileTransferStatusNotification'], ms,
        (m) => m.FileTransferStatusNotification.success === false).then((m) => m.FileTransferStatusNotification.message), STEP_MS);
    void send(from, to, 'too big.bin', 7, SIZE, STEP_MS).catch(() => {});
    check(`${to.name} with 4 MB left, offered 10 MB`, await refused, (o) => /does not fit/.test(o));
    await cdp.send('Storage.overrideQuotaForOrigin', { origin });
}

/** A deleted account leaves neither what it received nor what it was staging. */
async function deleted(who) {
    const staged = await who.page.evaluate((c) => window.files.stage(BigInt(c), 'half.bin', 8, 5 << 20, 1 << 20), String(who.cid));
    if (staged.refused) throw new Error(staged.refused);
    const files = () => who.page.evaluate(() => window.files.kept());
    // The store is this account's alone, and what it received is filed under who sent it.
    const its = (paths) => paths.filter((p) => p.includes('transfers/') || p.includes('staged/'));
    // What was staged goes in the background, once nothing reads it: so do the files sent above.
    const settled = async (left) => {
        const deadline = Date.now() + STEP_MS;
        for (;;) {
            const now = its(await files());
            if (left(now) || Date.now() > deadline) return now;
            await new Promise((r) => setTimeout(r, 250));
        }
    };
    // Chromium keeps an open writer's bytes beside the file, as `.crswap`: one file being staged, not two.
    const staging = (paths) => paths.filter((p) => p.includes('staged/') && !p.endsWith('.crswap'));
    const before = await settled((now) => staging(now).length === 1);
    check(`${who.name} keeps files before`, before.length - staging(before).length, (n) => n > 0);
    check(`${who.name} is staging`, staging(before).length, 1);
    await act(who.page, `() => ({ Deregister: { request_id: crypto.randomUUID(), cid: ${who.cid}n } })`);
    const answer = await waitFor(who.page, ['DeregisterSuccess', 'DeregisterFailure'], STEP_MS);
    if (!answer.DeregisterSuccess) throw new Error(JSON.stringify(answer));
    const left = await settled((now) => now.length === 0);
    check(`${who.name} deleted, files left`, left.join(', '), '');
}

const browser = await playwright[engine].launchPersistentContext(profile, { headless: true });
let failed = false;
try {
    await installed.start();
    const alice = { name: 'alice (installed)', page: await browser.newPage() };
    await openE2ePage(alice.page, origin, 'alice');
    await alice.page.evaluate(([u, a, ms]) => window.e2e.bindInstalled(u, a, ms), [installed.url, agentOver({ kind: 'in_memory' }), READY_MS]);
    const bob = await inPage(browser, origin, 'bob', `e2e-files-bob-${stamp}`, 'probe', READY_MS);
    const carol = await inPage(browser, origin, 'carol', `e2e-files-carol-${stamp}`, 'indexeddb', READY_MS);
    // Chromium gives the probing tab OPFS; WebKit as Playwright ships it gives a worker none, so there
    // both agents keep files in IndexedDB and the OPFS path is proved by the Chromium run alone.
    const probed = engine === 'chromium' ? 'opfs' : 'indexeddb';
    check('bob and carol keep files in', `${bob.backend.kind}, ${carol.backend.kind}`, `${probed}, indexeddb`);
    alice.cid = await account(alice.page, tcp, 'alice', `alice${stamp}`, null, STEP_MS);
    bob.cid = await account(bob.page, ws, 'bob', `bob${stamp}`, null, STEP_MS);
    carol.cid = await account(carol.page, ws, 'carol', `carol${stamp}`, null, STEP_MS);
    for (const [from, to] of [[alice, bob], [bob, carol], [alice, carol]]) {
        await pair(from, to, STEP_MS);
        await forgetPairing(from, to);
    }

    const directions = [[alice, bob, 1], [bob, alice, 2], [bob, carol, 3], [carol, bob, 4]];
    for (const [from, to, seed] of directions) {
        check(`${from.name} to ${to.name}, ${SIZE} bytes`, (await send(from, to, `file ${seed}.bin`, seed, SIZE, STEP_MS)).outcome);
        check(`${from.name} to ${to.name}, an empty file`, (await send(from, to, `empty ${seed}.txt`, seed, 0, STEP_MS)).outcome);
    }
    for (const [from, to] of [[alice, bob], [bob, alice], [bob, carol]]) await sameName(from, to);
    // From alice, whose own files are not under this origin's quota.
    for (const to of [bob, carol]) await noRoom(browser, alice, to);
    for (const who of [carol, bob]) await deleted(who);
    step('all', 'PASS: files');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    installed.stop();
    await browser.close();
}
process.exit(failed ? 1 : 0);
