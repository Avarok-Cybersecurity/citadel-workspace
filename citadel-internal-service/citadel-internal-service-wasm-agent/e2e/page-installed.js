// How an E2E page reaches the installed agent, by the address the run gives it:
// - `ws://127.0.0.1:<port>`: the WebSocket bridge (loopback-websocket).
// - `wt:<port>.<hash>`: WebTransport, the agent's menu-bar link, as a hosted page is given it in
//   its `#wt=` fragment. The page pins the link's hash, then the hashes the agent announces, as
//   the app stores them (citadel-workspaces loopback-wt/hash-store.ts) so a later session pins the newest.
import { createAgentTransport } from './transport/agent-transport.js';
import { openBrowserWebTransport } from './transport/loopback-webtransport.js';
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

/** What the agent the client was last bound to said as it greeted (production: agent-facts.ts). */
export function greetedPageValues(responses) {
    const greeting = [...responses].reverse().find((m) => Object.keys(m)[0] === 'ServiceConnectionAccepted');
    return greeting?.ServiceConnectionAccepted.takes_page_values === true ? 'takes-page-values' : 'predates-page-values';
}
