/** Small, pure helpers for the WebRTC page host (rtc-page-host.ts). */
import type { IceCandidateLike, PeerConnectionLike, WireCandidate, WireRoute } from './rtc-page-types.js';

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
 * How long gathering may run once it has something to offer, as the SDK's own page host allows
 * (`wasm_rtc.rs` GATHER_PATIENCE). A relay that never answers keeps a browser gathering for many
 * seconds; everything that does answer does so well within this.
 */
const GATHER_PATIENCE_MS = 4000;

/**
 * The ICE candidates `pc` gathers: all of them once gathering completes (the null candidate), or
 * those found when the patience above is spent, waiting on for the first when there is none yet.
 * Listen before setting the local description, so no candidate is missed.
 */
export function gatherCandidates(pc: PeerConnectionLike, patienceMs: number = GATHER_PATIENCE_MS): Promise<WireCandidate[]> {
    const gathered: WireCandidate[] = [];
    return new Promise((resolve) => {
        let done = false;
        let impatient = false;
        const finish = (): void => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(gathered);
        };
        const timer = setTimeout(() => {
            impatient = true;
            if (gathered.length > 0) finish();
        }, patienceMs);
        pc.addEventListener('icecandidate', (event) => {
            if (done) return;
            const candidate = field(event, 'candidate') as IceCandidateLike | null | undefined;
            if (candidate === null || candidate === undefined || candidate.candidate === '') return finish();
            gathered.push({
                candidate: candidate.candidate,
                sdp_mid: candidate.sdpMid ?? null,
                sdp_mline_index: candidate.sdpMLineIndex ?? null,
            });
            if (impatient) finish();
        });
    });
}

/**
 * The route `pc` uses, from the candidates of its selected pair: a `relay` one belongs to a TURN
 * server. The pair is the one the transport names, or (Firefox names none) the succeeded pair
 * marked selected or nominated.
 */
export async function selectedRoute(pc: PeerConnectionLike): Promise<WireRoute> {
    const stats = [...(await pc.getStats()).values()];
    const named = stats.filter((s) => field(s, 'type') === 'transport').map((s) => field(s, 'selectedCandidatePairId')).find((id) => id !== undefined);
    const pair = stats.find((s) => field(s, 'type') === 'candidate-pair' && (named === undefined
        ? field(s, 'state') === 'succeeded' && (field(s, 'selected') === true || field(s, 'nominated') === true)
        : field(s, 'id') === named));
    if (pair === undefined) throw new Error('the statistics name no selected candidate pair');
    const relayed = ['localCandidateId', 'remoteCandidateId'].map((key) => {
        const kind = field(stats.find((s) => field(s, 'id') === field(pair, key)), 'candidateType');
        if (typeof kind !== 'string') throw new Error(`the selected pair has no ${key}`);
        return kind === 'relay';
    });
    if (relayed.every(Boolean)) return 'relayed_both';
    return relayed.some(Boolean) ? 'relayed' : 'direct';
}
