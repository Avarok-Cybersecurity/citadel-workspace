/**
 * The page's half of the in-page agent's WebRTC bridge. A dedicated Worker has no
 * RTCPeerConnection, so the agent's `PortRtcHost` (citadel-internal-service-wasm-agent
 * `rtc_bridge.rs`) asks this host, over a MessagePort, to hold each peer connection and its
 * data channels on the page. Channel bytes cross as transferred ArrayBuffers, never copied by
 * the port.
 */
import type {
    BridgePortLike,
    DataChannelLike,
    PageToWorker,
    PeerConnectionLike,
    RtcPageHostDeps,
    WireCandidate,
    WireChannel,
    WireDescription,
    WireRelay,
    WireRoute,
    WorkerToPage,
} from './rtc-page-types.js';
import { addCandidates, field, isArrayBuffer, roundTripMillis, selectedRelay, selectedRoute } from './rtc-page-util.js';
import { candidatesOf, gatherCandidates, NoIceCandidatesError, OPENING, RESTARTING } from './rtc-gather.js';

/** Labels and the pre-negotiated id the SDK's own page host uses (`wasm_rtc.rs`). */
const RELIABLE_LABEL = 'citadel';
const UNRELIABLE_LABEL = 'citadel-udp';
const UNRELIABLE_ID = 101;
/** What may wait in the browser: a few datagrams. There they can no longer be overtaken. */
const MAX_UNSENT = 4096;
const ROUND_TRIP_EVERY_MS = 1000;

/** What a request is answered with, apart from its error. */
type Answer = { description?: WireDescription; route?: WireRoute; relay?: WireRelay | null };
const NOTHING = { failure: null, description: null, route: null };

interface Peer {
    pc: PeerConnectionLike;
    channels: Map<WireChannel, Promise<DataChannelLike>>;
    gatherDeadlineMs: number;
    /** When the worker may next be told the round trip; undefined for one that does not take it. */
    roundTripDue: number | undefined;
}

export class RtcPageHost {
    private readonly peers = new Map<number, Peer | { failed: string }>();

    constructor(
        private readonly port: BridgePortLike,
        private readonly createPeerConnection: RtcPageHostDeps['createPeerConnection'],
    ) {
        port.onmessage = (event) => this.receive(event.data as WorkerToPage);
    }

    /** Closes every peer connection and the port. */
    close(): void {
        for (const peer of this.peers.values()) if ('pc' in peer) peer.pc.close();
        this.peers.clear();
        this.port.onmessage = null;
        this.port.close();
    }

    private post(message: PageToWorker, transfer: ArrayBuffer[] = []): void {
        this.port.postMessage(message, transfer);
    }

    private receive(message: WorkerToPage): void {
        switch (message.op) {
            case 'create':
                return this.create(message);
            case 'offer':
            case 'accept':
            case 'answer':
            case 'open':
            case 'route':
                return void this.answer(message.id, () => this.respond(message));
            case 'send':
                return void this.send(message);
            case 'close_channel':
                return void this.withChannel(message.peer, message.channel, (dc) => dc.close());
            case 'close':
                return this.closePeer(message.peer);
            default:
                console.warn('[rtc page host] a message outside the bridge', message);
        }
    }

    private create(m: Extract<WorkerToPage, { op: 'create' }>): void {
        let pc: PeerConnectionLike;
        try {
            pc = this.createPeerConnection({
                iceServers: m.ice_servers.map((s) => ({
                    urls: s.urls,
                    ...(s.username === null ? {} : { username: s.username }),
                    ...(s.credential === null ? {} : { credential: s.credential }),
                })),
                iceTransportPolicy: m.relay_only ? 'relay' : 'all',
            });
        } catch (err) {
            this.peers.set(m.peer, { failed: `this page cannot create a peer connection: ${String(err)}` });
            return;
        }
        const channels = new Map<WireChannel, Promise<DataChannelLike>>();
        if (m.role === 'initiator') {
            channels.set('reliable', Promise.resolve(this.forward(m.peer, 'reliable', pc.createDataChannel(RELIABLE_LABEL, { ordered: true }))));
        } else {
            channels.set('reliable', new Promise((resolve) => pc.addEventListener('datachannel', (event) => {
                const dc = field(event, 'channel') as DataChannelLike;
                resolve(this.forward(m.peer, 'reliable', dc));
            })));
        }
        if (m.unreliable) {
            const dc = pc.createDataChannel(UNRELIABLE_LABEL, { ordered: false, maxRetransmits: 0, negotiated: true, id: UNRELIABLE_ID });
            dc.bufferedAmountLowThreshold = MAX_UNSENT;
            channels.set('unreliable', Promise.resolve(this.forward(m.peer, 'unreliable', dc)));
        }
        this.peers.set(m.peer, { pc, channels, gatherDeadlineMs: m.gather_deadline_ms, roundTripDue: m.round_trips === true ? 0 : undefined });
    }

    /** Every message, error and close on `dc`, to the worker; the bytes are transferred. */
    private forward(peer: number, channel: WireChannel, dc: DataChannelLike): DataChannelLike {
        dc.binaryType = 'arraybuffer';
        dc.addEventListener('message', (event) => {
            const data = field(event, 'data');
            if (isArrayBuffer(data)) this.post({ kind: 'message', peer, channel, data }, [data]);
        });
        dc.addEventListener('close', () => this.post({ kind: 'closed', peer, channel }));
        dc.addEventListener('error', () => this.post({ kind: 'error', peer, channel, reason: 'DataChannel error' }));
        return dc;
    }

    private peer(id: number): Peer {
        const peer = this.peers.get(id);
        if (peer === undefined) throw new Error(`no peer connection ${id} on this page`);
        if ('failed' in peer) throw new Error(peer.failed);
        return peer;
    }

    private async answer(id: number, run: () => Promise<Answer>): Promise<void> {
        try {
            this.post({ kind: 'reply', id, error: null, ...NOTHING, ...(await run()) });
        } catch (err) {
            const failure = err instanceof NoIceCandidatesError ? { no_ice_candidates: { deadline_ms: err.deadlineMs } } : null;
            this.post({ kind: 'reply', id, error: err instanceof Error ? err.message : String(err), ...NOTHING, failure });
        }
    }

    private async respond(m: Extract<WorkerToPage, { op: 'offer' | 'accept' | 'answer' | 'open' | 'route' }>): Promise<Answer> {
        const { pc, channels, gatherDeadlineMs } = this.peer(m.peer);
        // A description asked for once the peer was met starts ICE again on the same connection.
        const met = pc.remoteDescription !== null;
        const gather = () => gatherCandidates(pc, met ? RESTARTING : OPENING, gatherDeadlineMs);
        switch (m.op) {
            case 'offer': {
                const offer = await pc.createOffer({ iceRestart: met });
                const gathered = gather();
                await pc.setLocalDescription({ type: 'offer', sdp: offer.sdp ?? '' });
                return { description: { sdp: offer.sdp ?? '', ice_candidates: candidatesOf(await gathered) } };
            }
            case 'accept': {
                const gathered = gather();
                await pc.setRemoteDescription({ type: 'offer', sdp: m.offer.sdp });
                await addRemote(m.peer, pc, m.offer.ice_candidates);
                const answer = await pc.createAnswer();
                await pc.setLocalDescription({ type: 'answer', sdp: answer.sdp ?? '' });
                return { description: { sdp: answer.sdp ?? '', ice_candidates: candidatesOf(await gathered) } };
            }
            case 'answer': {
                await pc.setRemoteDescription({ type: 'answer', sdp: m.answer.sdp });
                await addRemote(m.peer, pc, m.answer.ice_candidates);
                return {};
            }
            case 'open': {
                const dc = channels.get(m.channel);
                if (dc === undefined) throw new Error(`no ${m.channel} channel on peer connection ${m.peer}`);
                await opened(pc, await dc);
                return {};
            }
            case 'route':
                return { route: await selectedRoute(pc), ...(m.with_relay === true ? { relay: await selectedRelay(pc) } : {}) };
        }
    }

    private async withChannel(peer: number, channel: WireChannel, act: (dc: DataChannelLike) => void): Promise<void> {
        const found = this.peers.get(peer);
        const dc = found !== undefined && 'pc' in found ? found.channels.get(channel) : undefined;
        if (dc === undefined) return;
        try {
            act(await dc);
        } catch (err) {
            this.post({ kind: 'error', peer, channel, reason: String(err) });
        }
    }

    private async send({ peer, channel, data }: Extract<WorkerToPage, { op: 'send' }>): Promise<void> {
        await this.withChannel(peer, channel, (dc) => dc.send(data));
        if (channel !== 'unreliable') return;
        await this.withChannel(peer, channel, (dc) => whenLow(dc, () => this.post({ kind: 'sent', peer })));
        await this.tellRoundTrip(peer);
    }

    /** While datagrams are sent, the worker is told now and then how long the way there and back takes. */
    private async tellRoundTrip(id: number): Promise<void> {
        const peer = this.peers.get(id);
        if (peer === undefined || !('pc' in peer) || peer.roundTripDue === undefined || peer.roundTripDue > performance.now()) return;
        peer.roundTripDue = performance.now() + ROUND_TRIP_EVERY_MS;
        try {
            const millis = await roundTripMillis(peer.pc);
            if (millis !== null) this.post({ kind: 'round_trip', peer: id, millis });
        } catch (err) {
            console.warn(`[rtc page host] peer connection ${id}: no round trip to tell: ${String(err)}`);
        }
    }

    private closePeer(id: number): void {
        const peer = this.peers.get(id);
        this.peers.delete(id);
        if (peer !== undefined && 'pc' in peer) peer.pc.close();
    }
}

/** Adds the peer's candidates to `pc`, saying which the browser refused and skipped (never where). */
async function addRemote(peer: number, pc: PeerConnectionLike, candidates: WireCandidate[]): Promise<void> {
    const refused = await addCandidates(pc, candidates);
    if (refused.length > 0) {
        console.warn(`[rtc page host] peer connection ${peer}: skipped ${refused.length} of ${candidates.length} remote candidates the browser refused: ${refused.join(', ')}`);
    }
}

/** Calls `then` once the browser holds little of what `dc` was given. */
function whenLow(dc: DataChannelLike, then: () => void): void {
    if (dc.bufferedAmount <= MAX_UNSENT) return then();
    dc.addEventListener('bufferedamountlow', then, { once: true });
}

/** Resolves once `dc` is open; rejects if it closes or the connection fails first. */
function opened(pc: PeerConnectionLike, dc: DataChannelLike): Promise<void> {
    if (dc.readyState === 'open') return Promise.resolve();
    return new Promise((resolve, reject) => {
        dc.addEventListener('open', () => resolve());
        dc.addEventListener('close', () => reject(new Error('the data channel closed before it opened')));
        dc.addEventListener('error', () => reject(new Error('the data channel failed before it opened')));
        pc.addEventListener('connectionstatechange', () => {
            if (pc.connectionState === 'failed') reject(new Error('the peer connection failed (ICE found no path)'));
        });
    });
}
