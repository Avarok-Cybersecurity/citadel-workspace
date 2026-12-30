/** Small, pure helpers for the WebRTC page host (rtc-page-host.ts). */
import type { IceCandidateLike, PeerConnectionLike, WireCandidate, WireRelay, WireRoute } from './rtc-page-types.js';

/** `event[name]`, or undefined when `event` is not an object. */
export function field(event: unknown, name: string): unknown {
    return typeof event === 'object' && event !== null ? (event as Record<string, unknown>)[name] : undefined;
}

/**
 * Whether `value` is an ArrayBuffer. Not `instanceof`: a buffer from another realm (a worker,
 * a frame) is not an instance of this realm's ArrayBuffer.
 */
export function isArrayBuffer(value: unknown): value is ArrayBuffer {
    return Object.prototype.toString.call(value) === '[object ArrayBuffer]';
}

export function toBrowserCandidate(c: WireCandidate): IceCandidateLike {
    return { candidate: c.candidate, sdpMid: c.sdp_mid, sdpMLineIndex: c.sdp_mline_index };
}

const PROTOCOLS = new Set(['udp', 'tcp']);
const TYPES = new Set(['host', 'srflx', 'prflx', 'relay']);

/**
 * What a candidate is, never where: its transport and its type, each from a fixed list ('other'
 * for anything else), so an unreadable line cannot carry an address into a log.
 */
export function candidateKind(candidate: string): string {
    const fields = candidate.trim().split(/\s+/);
    const protocol = (fields[2] ?? '').toLowerCase();
    const type = fields[fields.indexOf('typ') + 1] ?? '';
    return `${PROTOCOLS.has(protocol) ? protocol : 'other'} ${fields.includes('typ') && TYPES.has(type) ? type : 'other'}`;
}

/**
 * Adds each of `candidates` to `pc`. A browser may refuse one it cannot use (WebKitGTK refused a
 * port it called invalid) while the rest are good, and ICE needs only one pair: the refused one is
 * skipped, not the whole description. Returns what was refused, by kind and error name only.
 */
export async function addCandidates(pc: PeerConnectionLike, candidates: WireCandidate[]): Promise<string[]> {
    const refused: string[] = [];
    for (const c of candidates) {
        try {
            await pc.addIceCandidate(toBrowserCandidate(c));
        } catch (err) {
            const name = field(err, 'name');
            refused.push(`${candidateKind(c.candidate)} (${typeof name === 'string' ? name : 'error'})`);
        }
    }
    return refused;
}

/**
 * The candidate pair `pc` has selected: the one the transport names, or (Firefox names none) the
 * succeeded pair marked selected or nominated.
 */
async function selectedPair(pc: PeerConnectionLike): Promise<{ pair: unknown; stats: unknown[] }> {
    const stats = [...(await pc.getStats()).values()];
    const named = stats.filter((s) => field(s, 'type') === 'transport').map((s) => field(s, 'selectedCandidatePairId')).find((id) => id !== undefined);
    const pair = stats.find((s) => field(s, 'type') === 'candidate-pair' && (named === undefined
        ? field(s, 'state') === 'succeeded' && (field(s, 'selected') === true || field(s, 'nominated') === true)
        : field(s, 'id') === named));
    if (pair === undefined) throw new Error('the statistics name no selected candidate pair');
    return { pair, stats };
}

async function selectedCandidates(pc: PeerConnectionLike): Promise<{ local: unknown; remote: unknown }> {
    const { pair, stats } = await selectedPair(pc);
    const candidate = (key: string): unknown => {
        const found = stats.find((s) => field(s, 'id') === field(pair, key));
        if (typeof field(found, 'candidateType') !== 'string') throw new Error(`the selected pair has no ${key}`);
        return found;
    };
    return { local: candidate('localCandidateId'), remote: candidate('remoteCandidateId') };
}

const isRelay = (candidate: unknown): boolean => field(candidate, 'candidateType') === 'relay';

/** The route `pc` uses: a `relay` candidate of its selected pair belongs to a TURN server. */
export async function selectedRoute(pc: PeerConnectionLike): Promise<WireRoute> {
    const { local, remote } = await selectedCandidates(pc);
    if (isRelay(local) && isRelay(remote)) return 'relayed_both';
    return isRelay(local) || isRelay(remote) ? 'relayed' : 'direct';
}

const RELAY_TRANSPORTS: readonly NonNullable<WireRelay['transport']>[] = ['udp', 'tcp', 'tls'];

/** The TURN server this page sends through; null when it sends to the peer, or to the peer's relay. */
export async function selectedRelay(pc: PeerConnectionLike): Promise<WireRelay | null> {
    const { local } = await selectedCandidates(pc);
    if (!isRelay(local)) return null;
    const url = field(local, 'url');
    return {
        url: typeof url === 'string' ? url : null,
        transport: RELAY_TRANSPORTS.find((t) => t === field(local, 'relayProtocol')) ?? null,
    };
}

/** The round trip of the pair in use, in whole milliseconds; null until the browser has measured one. */
export async function roundTripMillis(pc: PeerConnectionLike): Promise<number | null> {
    const seconds = field((await selectedPair(pc)).pair, 'currentRoundTripTime');
    return typeof seconds === 'number' && seconds >= 0 ? Math.round(seconds * 1000) : null;
}
