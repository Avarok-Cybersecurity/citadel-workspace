// One page = one in-page agent (a Worker) + the page's WASM client bound to it through the
// production WorkerAgentTransport. The driver (run.mjs) calls window.e2e.* to act.
import initClient, * as client from './client-pkg/citadel_internal_service_wasm_client.js';
import { createAgentTransport } from './transport/agent-transport.js';
import { browserNetworkSignals } from './transport/network-signals.js';
import { AgentLeaseHeldError, AgentStoreHeldError } from './transport/agent-errors.js';
import { StandbyAgent } from './transport/standby-agent.js';
import { handOverToInstalledAgent, mirrorInstalledAgent, exportAccountRecords, writerLease } from './transport/handover.js';
import { moveKeptFiles } from './transport/kept-files.js';
import { keptConversations, moveKeptMessages } from './transport/kept-messages.js';
import { bringAccountsBack } from './transport/handover-return.js';
import { agentStoreExists, probeAgentStore, storagePersistence } from './transport/agent-store.js';
import { keptFiles, pageFiles } from './page-files.js';
import { giveSessionsBack, installedTransport, keptSessions, portOver, readsKinds, shownBy } from './page-installed.js';

const responses = [];
const waiters = [];
const show = (line) => { document.getElementById('log').textContent += `${line}\n`; };

globalThis.onWasmWebSocketDisconnected = (reason) => show(`DISCONNECTED ${reason}`);
globalThis.wasmDebugLog = (s) => console.debug(s);

function deliver(message) {
    responses.push(message);
    for (const w of waiters.splice(0)) if (!w(message)) waiters.push(w);
}

// Survives the client being moved between agents (handover.mjs): a closed stream is retried.
async function pump() {
    for (;;) {
        try { deliver(await client.next_message()); } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
}

const clientPort = portOver(client, (...asked) => window.e2e.waitFor(...asked));
const worker = () => new Worker('./worker/agent-worker.js', { type: 'module' });
const base = (agent) => { const { role, ...rest } = agent; return rest; };

const kind = (message) => Object.keys(message)[0];
/** What the agent the client is bound to said: the first thing on a connection, forgotten before the next one. */
const greeting = async () => Object.values(await window.e2e.waitFor(['ServiceConnectionAccepted'], REQUEST_MS))[0];
const greetedPageValues = async () => readsKinds(await greeting());
/** The installed agent, shown the standby's accounts. */
const installedPort = shownBy(() => window.e2e.standby, greeting, clientPort);
const bindTo = async (transport, how) => {
    window.e2e.forget('ServiceConnectionAccepted');
    window.e2e.transport = transport;
    await transport[how](client);
};

const channelMessages = { reliable: 0, unreliable: 0 };
// Test-only: when set, every send on this page's data channels is silently dropped while the
// channels stay open, as a broken page host or a blackholing middlebox would.
let blackholed = false;
function countChannels(pc) {
    const count = (dc) => {
        dc.addEventListener('message', () => {
            channelMessages[dc.label === 'citadel-udp' ? 'unreliable' : 'reliable'] += 1;
        });
        const send = dc.send.bind(dc);
        dc.send = (data) => { if (!blackholed) send(data); };
    };
    const create = pc.createDataChannel.bind(pc);
    pc.createDataChannel = (label, init) => { const dc = create(label, init); count(dc); return dc; };
    pc.addEventListener('datachannel', (event) => count(event.channel));
    return pc;
}

/** The P2P path a response reports, if it reports one. */
function pathOf(message) {
    const body = message[kind(message)];
    return (kind(message) === 'PeerConnectSuccess' || kind(message) === 'PeerPathChangedNotification') ? body.path : undefined;
}

// The page holds the agent's RTCPeerConnections when the agent asks for a page host. Each data
// channel's inbound messages are counted, as evidence of which path carried bytes.
const rtcPageHostFor = (agent) => (agent.webrtc === 'page_host'
    ? { createPeerConnection: (config) => countChannels(new RTCPeerConnection(config)), createMessageChannel: () => new MessageChannel() }
    : null);
// What a phone's page forwards: the browser's own network signals, as the app wires them.
const networkSignals = browserNetworkSignals({ window, document, connection: navigator.connection });
// The app's own bounds (citadel-workspaces in-page-agent.ts).
const LIVENESS = { quietMs: 10_000, answerMs: 8_000, graceMs: 2_000 };
const activeTransport = (agent, readyTimeoutMs) =>
    createAgentTransport({ kind: 'worker', createWorker: worker, agent, readyTimeoutMs, rtcPageHost: rtcPageHostFor(agent), networkSignals, liveness: LIVENESS });

const REQUEST_MS = 60_000;
/** Files through this page's client (files.mjs). */
window.files = pageFiles(
    (request) => client.send_direct_to_internal_service(request),
    (kinds, id) => window.e2e.waitFor(kinds, REQUEST_MS, (m) => Object.values(m)[0].request_id === id),
);
window.files.kept = () => keptFiles(window.e2e.agent.backend);

window.e2e = {
    async start(agent, readyTimeoutMs) {
        window.e2e.agent = agent;
        await initClient();
        window.e2e.readyMs = readyTimeoutMs;
        const transport = activeTransport(agent, readyTimeoutMs);
        try {
            await transport.connect(client);
        } catch (err) {
            // Another tab's agent holds this store: this page runs none (persist.mjs asserts it).
            if (err instanceof AgentStoreHeldError) return `store_held ${err.store}`;
            // The installed agent is the writer (handover.mjs asserts it).
            if (err instanceof AgentLeaseHeldError) return `lease_held ${err.reason}`;
            throw err;
        }
        window.e2e.transport = transport;
        void pump();
        return transport.kind;
    },
    /**
     * The page bound to the installed agent at `url` (page-installed.js) from the start, as a page that found one
     * running does; `agent` is the in-page agent it keeps as a standby and starts if that dies.
     */
    async bindInstalled(url, agent, readyTimeoutMs) {
        window.e2e.agent = agent;
        window.e2e.readyMs = readyTimeoutMs;
        await initClient();
        await bindTo(installedTransport(url), 'connect');
        void pump();
    },
    /**
     * As `bindInstalled`, in a browser whose own agent may have gone on meanwhile: what it did is
     * given back before this page sends anything (production bringAccountsBack). Says how it went,
     * and whether the browser has a store at all, as the page asks first.
     */
    async comeBack(url, agent, readyTimeoutMs, leaseTtlMs) {
        await window.e2e.bindInstalled(url, agent, readyTimeoutMs);
        const everUsed = await agentStoreExists(agent.backend, navigator.storage, globalThis.indexedDB);
        await window.e2e.restartStandby();
        const back = await bringAccountsBack(window.e2e.standby, installedPort, BigInt(leaseTtlMs), greetedPageValues);
        await window.e2e.mirror(leaseTtlMs);
        return { everUsed, kind: back.kind };
    },
    /** The store this browser can keep an agent's accounts in, named `name`. */
    probe: (name) => probeAgentStore(navigator.storage, globalThis.indexedDB, name),
    persistence: () => storagePersistence(navigator.storage),
    async send(request) {
        await client.send_direct_to_internal_service(request);
    },
    /** The first response (already received or still to come) whose variant is in `kinds`. */
    waitFor(kinds, timeoutMs, also = () => true) {
        const match = (m) => kinds.includes(kind(m)) && also(m);
        const seen = responses.find(match);
        if (seen) return Promise.resolve(seen);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`no ${kinds} within ${timeoutMs} ms; saw ${responses.map(kind)}`)), timeoutMs);
            waiters.push((m) => { if (!match(m)) return false; clearTimeout(timer); resolve(m); return true; });
        });
    },
    /** The first response of variant `k` at or after index `from` in the order received. */
    waitForNth(k, from, timeoutMs) {
        const seen = responses.slice(from).find((m) => kind(m) === k);
        if (seen) return Promise.resolve(seen);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`no ${k} after #${from} within ${timeoutMs} ms`)), timeoutMs);
            waiters.push((m) => {
                if (kind(m) !== k || responses.indexOf(m) < from) return false;
                clearTimeout(timer);
                resolve(m);
                return true;
            });
        });
    },
    kinds: () => responses.map(kind),
    /** Browser to agent (production handOverToInstalledAgent), the client moved to `url`. */
    async handOver(url, leaseTtlMs) {
        const done = await handOverToInstalledAgent({
            inPage: clientPort,
            endInPage: async () => { await client.close_connection(); await window.e2e.transport.close(); },
            bindInstalled: async () => {
                await bindTo(installedTransport(url), 'reconnect');
                return clientPort;
            },
            installedPageValues: greetedPageValues,
            startStandby: async () => {
                window.e2e.standby = await StandbyAgent.start(worker, base(window.e2e.agent), window.e2e.readyMs);
                return window.e2e.standby;
            },
            showing: (standby, installed) => shownBy(() => standby, greeting, installed),
            leaseTtlMs: BigInt(leaseTtlMs),
        });
        return { lease: done.lease, written: done.written.map((key) => JSON.stringify(key, (_, v) => (typeof v === 'bigint' ? v.toString() : v))) };
    },
    /** Copies the installed agent's accounts into the browser; the lease it renewed. */
    mirror: async (leaseTtlMs) => (await mirrorInstalledAgent(installedPort, window.e2e.standby, BigInt(leaseTtlMs))).lease,
    /** The accounts whose kept session the browser's copy has. */
    keptSessions: () => keptSessions(window.e2e.standby),
    /** Gives the installed agent the kept sessions of the browser's copy (production kept-sessions-back.ts). */
    giveSessionsBack: (leaseTtlMs) => giveSessionsBack(window.e2e.standby, installedPort, leaseTtlMs),
    /** Moves what the browser kept to the installed agent; how many, and why any stayed. */
    async moveFiles(leaseTtlMs) {
        const { moved, left } = await moveKeptFiles({ standby: window.e2e.standby, installed: installedPort,
            mirror: () => window.e2e.mirror(leaseTtlMs), stopped: () => false });
        return { moved: moved.length, left: left.map((l) => `${l.file.file_name}: ${l.why}`) };
    },
    /** Moves the conversations the browser kept; how many, and why any stayed. */
    async moveMessages(leaseTtlMs) {
        const { moved, left } = await moveKeptMessages({ standby: window.e2e.standby, installed: installedPort,
            mirror: () => window.e2e.mirror(leaseTtlMs), stopped: () => false });
        return { moved: moved.length, left: left.map((l) => l.why) };
    },
    keptConversations: async () => (await keptConversations(window.e2e.standby)).length,
    standbyLease: () => writerLease(window.e2e.standby),
    /** The generation of each record `which` ('client' or 'standby') holds, by key. */
    async generations(which) {
        const records = await exportAccountRecords(which === 'client' ? clientPort : window.e2e.standby, null);
        return Object.fromEntries(records.records.map((r) => [JSON.stringify(r.key, (_, v) => (typeof v === 'bigint' ? v.toString() : v)),
            `${r.generation.lease}.${r.generation.seq}`]));
    },
    /** Agent to browser after the agent died: the standby ends and the active agent starts. */
    async takeOver() {
        window.e2e.standby.close('taking over');
        await client.close_connection().catch(() => {});
        try {
            await bindTo(activeTransport(window.e2e.agent, window.e2e.readyMs), 'reconnect');
        } catch (err) {
            if (err instanceof AgentLeaseHeldError) return `lease_held ${err.reason}`;
            throw err;
        }
        return 'worker';
    },
    /** Binds the client to the installed agent at `url` again (after a refused takeover). */
    async rebind(url) {
        await bindTo(installedTransport(url), 'reconnect');
    },
    /** Starts a standby again (after a refused takeover, say). */
    async restartStandby() {
        window.e2e.standby = await StandbyAgent.start(worker, base(window.e2e.agent), window.e2e.readyMs);
    },
    /** Drops the answers of variant `k` received so far, so a later `waitFor` sees the next. */
    forget(k) {
        for (let i = responses.length - 1; i >= 0; i -= 1) if (kind(responses[i]) === k) responses.splice(i, 1);
    },
    /** The answers of variant `k` received so far, removed. */
    takeAll(k) {
        const taken = responses.filter((m) => kind(m) === k);
        window.e2e.forget(k);
        return taken;
    },
    /** Every P2P path reported so far, in order. */
    paths: () => responses.map(pathOf).filter((p) => p !== undefined),
    channelMessages: () => ({ ...channelMessages }),
    blackhole(on) { blackholed = on; },
};
show('page loaded');
