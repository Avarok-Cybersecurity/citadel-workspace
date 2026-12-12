// A file transfer that is cut off, between two in-page agents (docs/IN-PAGE-AGENT.md, "Files"),
// in both browser stores: bob's is the browser's private file system, carol's is IndexedDB.
//
// 1. The sender's tab closes mid-transfer: the receiver is told, and keeps nothing of the file.
// 2. The sender comes back and sends it again: it arrives whole, under its own name.
// 3. The receiver's tab closes mid-transfer: what had arrived is gone when it opens again, and
//    the file sent again arrives whole, under its own name.
//
// Each in both directions, so both stores are on the receiving end.
//
// Usage: PLAYWRIGHT_FROM=... node files-interrupted.mjs <origin> <ws server> <engine> <profile dir>
import { account, pair, playwrightFrom, step } from './drive.mjs';
import { message, signedInAgain } from './handover-steps.mjs';
import { accept, check, forgetPairing, inPage, offer, reception, send } from './file-steps.mjs';

const [origin, ws, engine, profile] = process.argv.slice(2);
if (!origin || !ws || !engine || !profile) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node files-interrupted.mjs <origin> <ws server> <engine> <profile dir>');
}
const playwright = playwrightFrom(process.env.PLAYWRIGHT_FROM);

// Test bounds (PCND): a vanished peer is noticed by the link's own timeouts, up to a minute.
const READY_MS = 60_000;
const STEP_MS = 120_000;
// Long enough to be cut while it runs, on a loopback link.
const SIZE = 96 * 1024 * 1024;
const stamp = Date.now();
const context = await playwright[engine].launchPersistentContext(profile, { headless: true });

const open = async (who, kind) => ({ ...(await inPage(context, origin, who, `e2e-cut-${who}-${stamp}`, kind, READY_MS)), kind, who });

/** `who`'s tab, opened again over the same store, signed in with no password. */
async function reopen(who) {
    Object.assign(who, await open(who.who, who.kind));
    await signedInAgain(who, STEP_MS);
}

const received = async (who) => (await who.page.evaluate(() => window.files.kept())).filter((p) => p.includes('transfers/'));

/** Starts a transfer and resolves once `to` has some of it. */
async function underWay(from, to, name, seed) {
    const refused = await offer(from, to, name, seed, SIZE);
    if (refused !== null) throw new Error(refused);
    await accept(to, from, STEP_MS);
    const begun = await reception(to, true, STEP_MS);
    if (begun.failed) throw new Error(begun.failed);
    step(to.name, `is receiving ${name}`);
}

async function cut(from, to, seed) {
    const kept = (await received(to)).length;
    const name = `cut ${seed}.bin`;
    await underWay(from, to, name, seed);
    await from.page.close();
    step(from.name, 'tab closed mid-transfer');
    await reopen(from);
    // Told by the sender's return. One that never returns is dropped by the SDK's stall limit or
    // the server's reattach hold (minutes, citadel_proto's inbound_group_bounds.rs), too long to wait here.
    check(`${to.name} is told`, (await reception(to, false, STEP_MS)).failed, (o) => /Fail/.test(o ?? ''));
    check(`${to.name} keeps nothing of it`, (await received(to)).length, kept);
    await message(from, to, 'back', STEP_MS);
    const again = await send(from, to, name, seed, SIZE, STEP_MS);
    check(`${name} sent again`, again.outcome);
    check('its name', again.saved.split('/').pop(), name);

    const other = `cut ${seed + 1}.bin`;
    await underWay(from, to, other, seed + 1);
    await to.page.close();
    step(to.name, 'tab closed mid-transfer');
    await reopen(to);
    check(`${to.name}, open again, keeps`, (await received(to)).length, kept + 1);
    await message(to, from, 'back too', STEP_MS);
    const third = await send(from, to, other, seed + 1, SIZE, STEP_MS);
    check(`${other} sent again`, third.outcome);
    check('its name', third.saved.split('/').pop(), other);
}

let failed = false;
try {
    const bob = await open('bob', 'probe');
    const carol = await open('carol', 'indexeddb');
    const RESUME_LIFETIME_S = 3_600;
    bob.cid = await account(bob.page, ws, 'bob', `bob${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    carol.cid = await account(carol.page, ws, 'carol', `carol${stamp}`, RESUME_LIFETIME_S, STEP_MS);
    await pair(bob, carol, STEP_MS);
    await forgetPairing(bob, carol);
    await cut(bob, carol, 1);
    await cut(carol, bob, 3);
    step('all', 'PASS: interrupted files');
} catch (err) {
    failed = true;
    console.log(`FAILED: ${err.message}`);
} finally {
    await context.close();
}
process.exit(failed ? 1 : 0);
