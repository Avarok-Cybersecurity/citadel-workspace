// What the handover E2Es (handover.mjs, handover-back.mjs) share: the installed agent as a child
// process, and the checks that a session signed in again and still messages.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { act, expect, SECURITY, step, waitFor } from './drive.mjs';

/**
 * How the E2E pages reach the installed agent: E2E_INSTALLED_TRANSPORT=webtransport serves them
 * WebTransport alone (the hosted page's route, by the agent's menu-bar link); unset, the
 * WebSocket bridge every handover E2E was written against. Anything else stops the run.
 */
const TRANSPORTS = ['websocket', 'webtransport'];
const transport = process.env.E2E_INSTALLED_TRANSPORT ?? 'websocket';
if (!TRANSPORTS.includes(transport)) throw new Error(`E2E_INSTALLED_TRANSPORT must be one of ${TRANSPORTS} (got ${transport})`);

/**
 * How long the installed agent's lease lasts unrenewed, as the page asks for it (citadel-workspaces
 * in-page-agent.ts): the shortest an installed agent takes one for (kernel/handover/lease.rs).
 */
export const LEASE_TTL_MS = 30_000;

/** The native installed agent (examples/e2e_agent.rs), logging to `<dir>.log`. `url` is the
 * address a page binds to (page-installed.js), known once it has started. */
export function installedAgent(bin, port, origin, dir) {
    let child = null;
    let url = null;
    const args = [`127.0.0.1:${port}`, origin, dir, ...(transport === 'webtransport' ? ['webtransport'] : [])];
    return {
        get url() {
            if (url === null) throw new Error('the installed agent has not started');
            return url;
        },
        start() {
            child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: 'info' } });
            child.stderr.on('data', (d) => appendFileSync(`${dir}.log`, d));
            return new Promise((resolve, reject) => {
                child.stdout.on('data', (d) => {
                    appendFileSync(`${dir}.log`, d);
                    const on = /e2e agent on (ws:\/\/\S+|wt:\/\/\S+ link (\S+)),/.exec(String(d));
                    if (on === null) return;
                    url = on[2] === undefined ? on[1] : `wt:${on[2]}`;
                    resolve();
                });
                child.on('exit', (code) => reject(new Error(`the installed agent exited: ${code}`)));
            });
        },
        /** Killed outright, as a crash or a quit would end it: nothing is handed back. */
        stop() {
            if (child === null) return;
            child.removeAllListeners('exit');
            child.kill('SIGKILL');
            child = null;
        },
    };
}

export async function until(what, check, ms) {
    const deadline = Date.now() + ms;
    for (;;) {
        if (await check()) return step('check', what);
        if (Date.now() > deadline) throw new Error(`not within ${ms} ms: ${what}`);
        await new Promise((r) => setTimeout(r, 1_000));
    }
}

/** The agent's sessions and the ones it gave up on, as GetSessions reports them. */
export async function sessions(page, ms) {
    await act(page, `() => ({ GetSessions: { request_id: crypto.randomUUID() } })`);
    const answer = (await waitFor(page, ['GetSessionsResponse'], ms)).GetSessionsResponse;
    await page.evaluate(() => window.e2e.forget('GetSessionsResponse'));
    return answer;
}

/** `who`'s session is signed in again with no password, and the page claims it. */
export async function signedInAgain(who, ms) {
    await until(`${who.name}'s session is signed in again, with no password`,
        async () => (await sessions(who.page, ms)).sessions.some((s) => BigInt(s.cid) === who.cid), ms);
    await act(who.page, `() => ({ ConnectionManagement: { request_id: crypto.randomUUID(),
        management_command: { ClaimSession: { session_cid: ${who.cid}n, only_if_orphaned: false } } } })`);
    expect(await waitFor(who.page, ['ConnectionManagementSuccess', 'ConnectionManagementFailure'], ms), 'ConnectionManagementSuccess', who.name, 'ClaimSession');
    await who.page.evaluate(() => window.e2e.forget('ConnectionManagementSuccess'));
}

/** `from` connects to `to` again: P2P links do not move with a session. */
export async function reconnected(from, to, ms) {
    // Its own answer, by request id: a PeerConnectSuccess left from before the agent restarted, or
    // sent unasked when the peer dialled, would otherwise pass for it while the agent is still
    // connecting -- and a Message sent then finds no peer.
    const id = randomUUID();
    await act(from.page, `() => ({ PeerConnect: { request_id: '${id}', cid: ${from.cid}n, peer_cid: ${to.cid}n, udp_mode: 'Disabled',
        session_security_settings: ${JSON.stringify(SECURITY)}, peer_session_password: null, turn: null } })`);
    // An agent that signed in again by itself may have connected to the peer before this asked:
    // then it answers at once, and the other side is not asked.
    const asked = waitFor(to.page, ['PeerConnectNotification'], ms).then(() => true);
    asked.catch(() => undefined);
    const connected = waitFor(from.page, ['PeerConnectSuccess', 'PeerConnectFailure'], ms, id).then(() => false);
    connected.catch(() => undefined);
    if (await Promise.race([asked, connected])) {
        await to.page.evaluate(() => window.e2e.forget('PeerConnectNotification'));
        await act(to.page, `() => ({ PeerConnectAccept: { request_id: crypto.randomUUID(), cid: ${to.cid}n, peer_cid: ${from.cid}n, accept: true,
            udp_mode: 'Disabled', session_security_settings: ${JSON.stringify(SECURITY)}, peer_session_password: null, turn: null } })`);
    }
    const answer = await waitFor(from.page, ['PeerConnectSuccess', 'PeerConnectFailure'], ms, id);
    if (!answer.PeerConnectFailure?.message.startsWith('Already connected')) expect(answer, 'PeerConnectSuccess', from.name, 'PeerConnect');
    for (const kind of ['PeerConnectSuccess', 'PeerConnectFailure']) await from.page.evaluate((k) => window.e2e.forget(k), kind);
}

/** `from` connects to `to` again, then they message. */
export async function message(from, to, text, ms) {
    await reconnected(from, to, ms);
    for (const [a, b, t] of [[from, to, text], [to, from, `${text} (reply)`]]) {
        const id = randomUUID();
        await act(a.page, `() => ({ Message: { request_id: '${id}', cid: ${a.cid}n, peer_cid: ${b.cid}n,
            message: Array.from(new TextEncoder().encode(${JSON.stringify(t)})), security_level: 'Standard' } })`);
        // A send the agent refused is never delivered: say so here, with its reason, not later as silence.
        expect(await waitFor(a.page, ['MessageSendSuccess', 'MessageSendFailure'], ms, id), 'MessageSendSuccess', a.name, `sends "${t}"`);
        const got = expect(await messageFrom(b.page, a.cid, ms), 'MessageNotification', b.name, `receives "${t}"`);
        await b.page.evaluate(() => window.e2e.forget('MessageNotification'));
        const body = new TextDecoder().decode(Uint8Array.from(Object.values(got.message)));
        if (body !== t) throw new Error(`${b.name} received "${body}", not "${t}"`);
    }
}

/** The first MessageNotification from `peerCid`. A workspace server sends its own too (its answers
 * to the workspace requests a client makes on connecting), and those are not the peer's. */
async function messageFrom(page, peerCid, ms) {
    return page.evaluate(([peer, t]) => window.e2e.waitFor(['MessageNotification'], t, (m) => String(m.MessageNotification.peer_cid) === peer)
        .then((m) => JSON.stringify(m, (_, v) => (typeof v === 'bigint' ? v.toString() : v))), [String(peerCid), ms]).then(JSON.parse);
}
