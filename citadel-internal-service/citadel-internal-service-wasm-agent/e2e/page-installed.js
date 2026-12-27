// How an E2E page reaches the installed agent, by the address the run gives it:
// - `ws://127.0.0.1:<port>`: the WebSocket bridge (loopback-websocket).
// - `wt:<port>.<hash>`: WebTransport, the agent's menu-bar link, as a hosted page is given it in
//   its `#wt=` fragment. The page pins the link's hash, then the hashes the agent announces, as
//   the app stores them (citadel-workspaces loopback-wt/hash-store.ts) so a later session pins the newest.
import { createAgentTransport } from './transport/agent-transport.js';
import { openBrowserWebTransport } from './transport/loopback-webtransport.js';
import { showingAccounts } from './transport/account-proof.js';
import { exportAccountRecords, importAccountRecords } from './transport/handover.js';
import { isCertHashHex } from './transport/wt-frames.js';

/** The app's own bound for a WebTransport session to become ready (page-loopback.ts WT_SESSION_READY_MS). */
const WT_READY_MS = 5_000;
const LINK = /^wt:(\d{1,5})\.([0-9a-f]{64})$/;
/** The hashes this page holds for each agent port, newest announcement first. */
const stored = new Map();

/** The transport to the installed agent at `address`; anything unrecognised is refused. */
export function installedTransport(address) {
    if (address.startsWith('ws://')) return createAgentTransport({ kind: 'loopback-websocket', url: address });
    const link = LINK.exec(address);
    if (link === null || !isCertHashHex(link[2])) throw new Error(`not an installed-agent address: ${address}`);
    const [, port, hash] = link;
    if (!stored.has(port)) stored.set(port, [hash]);
    return createAgentTransport({
        kind: 'loopback-webtransport',
        url: `https://127.0.0.1:${port}/citadel-agent/v1`,
        hashes: async () => stored.get(port),
        open: openBrowserWebTransport,
        onAnnouncement: (hashes) => stored.set(port, [...hashes]),
        readyTimeoutMs: WT_READY_MS,
    });
}

const HANDOVER_ANSWERS = ['AccountRecordsExported', 'AccountRecordsImported', 'WriterLeaseState', 'HandoverFailure', 'KeptFiles', 'KeptMessages', 'AccountProof'];
/** The page's WASM client as a HandoverPort: the answer is the one carrying the request's id. */
export const portOver = (client, waitFor) => ({
    async request(request) {
        const id = Object.values(request)[0].request_id;
        const answered = waitFor(HANDOVER_ANSWERS, 60_000, (m) => Object.values(m)[0].request_id === id);
        await client.send_direct_to_internal_service(request);
        return answered;
    },
});

/** Which kinds of record the agent that greeted with `said` reads (production: agent-facts.ts). */
export function readsKinds(said) {
    if (said.takes_page_values !== true) return 'predates-page-values';
    return said.lends_file_keys === true ? 'lends-file-keys' : 'takes-page-values';
}

/**
 * `installed`, shown which accounts `standby()` holds before it is asked for any or given one
 * (production: showingAccounts over PAGE_PROOFS, lib/websocket/installed-page-values.ts).
 * `greeting` gives what the agent on this connection said, another object for each connection.
 */
export const shownBy = (standby, greeting, installed) => showingAccounts({ request: (r) => standby().request(r) }, {
    connection: async () => { const said = await greeting(); return said.takes_account_proofs === true ? said : null; },
    notShown: (why) => { throw why; },
})(installed);

const keptSessionsOf = async (standby) => {
    const copy = await exportAccountRecords(standby, null);
    return { ...copy, records: copy.records.filter((r) => typeof r.key === 'object' && 'KeptSession' in r.key && r.bytes !== null) };
};

/** The accounts whose kept session the browser's copy has. */
export const keptSessions = async (standby) => (await keptSessionsOf(standby)).records.map((r) => String(r.key.KeptSession.cid));

/** Gives the installed agent the kept sessions of the browser's copy (production kept-sessions-back.ts). */
export async function giveSessionsBack(standby, installed, leaseTtlMs) {
    const lease = { TakeLease: { ttl_ms: BigInt(leaseTtlMs) } };
    await importAccountRecords(installed, await keptSessionsOf(standby), lease, 'predates-page-values');
}
