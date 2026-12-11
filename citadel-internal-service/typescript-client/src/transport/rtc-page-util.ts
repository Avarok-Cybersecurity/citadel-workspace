/** Small, pure helpers for the WebRTC page host (rtc-page-host.ts). */
import type { IceCandidateLike, PeerConnectionLike, WireCandidate } from './rtc-page-types.js';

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

/**
 * Every ICE candidate `pc` gathers, once gathering completes (the null candidate). Listen
 * before setting the local description, so no candidate is missed.
 */
export function gatherCandidates(pc: PeerConnectionLike): Promise<WireCandidate[]> {
    const gathered: WireCandidate[] = [];
    return new Promise((resolve) => {
        let done = false;
        pc.addEventListener('icecandidate', (event) => {
            if (done) return;
            const candidate = field(event, 'candidate') as IceCandidateLike | null | undefined;
            if (candidate === null || candidate === undefined || candidate.candidate === '') {
                done = true;
                resolve(gathered);
                return;
            }
            gathered.push({
                candidate: candidate.candidate,
                sdp_mid: candidate.sdpMid ?? null,
                sdp_mline_index: candidate.sdpMLineIndex ?? null,
            });
        });
    });
}
