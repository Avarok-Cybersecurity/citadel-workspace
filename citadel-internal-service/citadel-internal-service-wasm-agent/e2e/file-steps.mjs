// One file sent as the UI sends it: staged, sent, offered, accepted, awaited and read back.
import { act, openAgent, openE2ePage, step, DIRECT_PATH, TENANT_HOST_SUFFIX, stunServers } from './drive.mjs';

/** The first message of variant `kind` on `page`, then dropped, so the next transfer's is read. */
async function take(page, kind, ms) {
    const got = await page.evaluate(([k, t]) => window.e2e.waitFor([k], t).then((m) =>
        JSON.stringify(m, (_, v) => (typeof v === 'bigint' ? v.toString() : v))), [kind, ms]).then(JSON.parse);
    await page.evaluate((k) => window.e2e.forget(k), kind);
    return got[kind];
}

/**
 * The reception's next turn on `to`: `{saved}` once it has begun when `begun`, else its end,
 * `{saved}` or `{failed}`.
 */
export async function reception(to, begun, ms) {
    return to.page.evaluate(async ([stopAtBegin, t]) => {
        const deadline = Date.now() + t;
        let saved = null;
        while (Date.now() < deadline) {
            for (const m of window.e2e.takeAll('FileTransferTickNotification')) {
                const { status } = m.FileTransferTickNotification;
                if (status.ReceptionBeginning) [saved] = status.ReceptionBeginning;
                if (status === 'ReceptionComplete') return { saved };
                if (status.Fail || status.Failed) return { failed: JSON.stringify(status) };
                if (stopAtBegin && status.ReceptionTick) return { saved };
            }
            await new Promise((r) => setTimeout(r, 50));
        }
        return { failed: `no end within ${t} ms` };
    }, [begun, ms]);
}

/** Stages and sends the file `seed`; resolves to why it was refused, or null. */
export async function offer(from, to, name, seed, size, transferType = 'FileTransfer') {
    const staged = await from.page.evaluate(([c, n, s, z]) => window.files.stage(BigInt(c), n, s, z), [String(from.cid), name, seed, size]);
    if (staged.refused) return `staging refused: ${staged.refused}`;
    const sent = await from.page.evaluate(([c, p, u, t]) => window.files.sendStaged(BigInt(c), BigInt(p), u, t),
        [String(from.cid), String(to.cid), staged.uploadId, transferType]);
    return sent.refused ? `sending refused: ${sent.refused}` : null;
}

/** Accepts the offer waiting on `to`; resolves to its transfer's id and the name it was offered under. */
export async function accept(to, from, ms) {
    const offered = await take(to.page, 'FileTransferRequestNotification', ms);
    // A u128 reaches the page as a string, and goes back as a bigint, as the UI sends it.
    const id = BigInt(offered.metadata.object_id);
    await to.page.evaluate(() => { window.e2e.forget('FileTransferTickNotification'); window.e2e.forget('FileTransferStatusNotification'); });
    await act(to.page, `() => ({ RespondFileTransfer: { cid: ${to.cid}n, peer_cid: ${from.cid}n, object_id: ${id}n,
        accept: true, download_location: null, request_id: crypto.randomUUID() } })`);
    return { id, name: offered.metadata.name };
}

/** 'same' when the file `saved` by transfer `id` on `to` is the file `seed`, else what is wrong. */
export function matches(to, from, saved, id, seed, size) {
    return to.page.evaluate(([c, p, path, i, s, z]) => window.files.matches(BigInt(c), BigInt(p), path, i === null ? null : BigInt(i), s, z),
        [String(to.cid), String(from.cid), saved, id === null ? null : String(id), seed, size]);
}

/** Stores the file `seed` with `to`, sealed, at `path` of `from`'s own filesystem there. */
export async function storeWith(from, to, path, seed, size, ms) {
    const transferType = { RemoteEncryptedVirtualFilesystem: { virtual_path: path, security_level: 'Standard' } };
    // An object to keep is taken without asking the person, so there is no offer to accept.
    await to.page.evaluate(() => window.e2e.forget('FileTransferTickNotification'));
    const refused = await offer(from, to, 'object', seed, size, transferType);
    if (refused !== null) throw new Error(refused);
    const { failed } = await reception(to, false, ms);
    if (failed) throw new Error(failed);
}

/** 'same' when the object `from` stored with `to` at `path` comes back to it as the file `seed`. */
export async function readBack(from, to, path, seed, size, ms) {
    await from.page.evaluate(() => window.e2e.forget('FileTransferTickNotification'));
    const asked = await from.page.evaluate(([c, p, v]) => window.files.pull(BigInt(c), BigInt(p), v), [String(from.cid), String(to.cid), path]);
    if (asked.refused) return asked.refused;
    const { failed } = await reception(from, false, ms);
    return failed ?? matches(from, to, path, null, seed, size);
}

/** `{saved, id, outcome}`: 'same' when the file `seed` of `size` bytes reached `to` whole, else what went wrong. */
export async function send(from, to, name, seed, size, ms) {
    const refused = await offer(from, to, name, seed, size);
    if (refused !== null) return { outcome: refused };
    // The agent answers the send before the SDK decides, so a refusal arrives as a later failure.
    const failed = from.page.evaluate((t) => window.e2e.waitFor(['SendFileRequestFailure'], t)
        .then((m) => `sending refused: ${m.SendFileRequestFailure.message}`, () => new Promise(() => {})), ms);
    const received = accept(to, from, ms).then(async ({ id }) => ({ id, ...(await reception(to, false, ms)) }))
        .catch((e) => ({ failed: e.message.split('\n')[0] }));
    const got = await Promise.race([failed, received]);
    if (typeof got === 'string') return { outcome: got };
    if (got.failed) return { outcome: `receiving failed: ${got.failed}` };
    return { ...got, outcome: await matches(to, from, got.saved, got.id, seed, size) };
}

/** Throws unless `outcome` is as `wanted` (a string, or what says whether it is). */
export function check(what, outcome, wanted = 'same') {
    const ok = typeof wanted === 'function' ? wanted(outcome) : outcome === wanted;
    if (!ok) throw new Error(`${what}: ${outcome}`);
    step('check', `${what}: ${outcome}`);
}

/** An in-page agent's config over `backend`. */
export const agentOver = (backend) => ({
    stun_servers: stunServers(), backend, server_certificate: 'self_signed_accepted',
    store_lock_wait_ms: 3_000, role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none', direct_path: DIRECT_PATH, tenant_host_suffix: TENANT_HOST_SUFFIX,
});

/** A tab running an in-page agent over the store `name`: `kind` 'indexeddb', or 'probe' for what this browser gives. */
export async function inPage(context, origin, who, name, kind, readyMs) {
    const probe = await context.newPage();
    await openE2ePage(probe, origin, `${who} probe`);
    const backend = kind === 'indexeddb' ? { kind, database: name } : await probe.evaluate((n) => window.e2e.probe(n), name);
    await probe.close();
    step(who, `store ${JSON.stringify(backend)}`);
    return { name: `${who} (in-page, ${backend.kind})`, backend, ...(await openAgent(context, origin, who, agentOver(backend), readyMs)) };
}

/** Pairing's answers, dropped, so a later wait for one sees the next. */
export async function forgetPairing(...people) {
    for (const who of people) {
        await who.page.evaluate(() => ['PeerRegisterNotification', 'PeerRegisterSuccess', 'PeerConnectNotification', 'PeerConnectSuccess']
            .forEach((k) => window.e2e.forget(k)));
    }
}
