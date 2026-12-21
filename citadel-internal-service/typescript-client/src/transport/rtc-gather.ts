/** When the WebRTC page host (rtc-page-host.ts) stops gathering ICE candidates. */
import type { IceCandidateLike, PeerConnectionLike, WireCandidate } from './rtc-page-types.js';
import { field } from './rtc-page-util.js';

/**
 * How long gathering may run once it has something to offer, as the SDK's own page host allows
 * (`gather.rs` GATHER_PATIENCE). A relay that never answers keeps a browser gathering for many
 * seconds; everything that does answer does so well within this.
 */
export const GATHER_PATIENCE_MS = 4000;

/** What a gathering found: its candidates, or none before its deadline. Never a rejection, so a
 * gathering whose request already failed for another reason leaves nothing unhandled. */
export type Gathered = { candidates: WireCandidate[] } | { noneWithinMs: number };

/** The browser found no ICE candidate before the deadline (the SDK's `NoIceCandidates`). */
export class NoIceCandidatesError extends Error {
    constructor(readonly deadlineMs: number) {
        super(`no ICE candidate was gathered within ${deadlineMs} ms`);
        this.name = 'NoIceCandidatesError';
    }
}

/** The candidates gathered, or the named failure when there were none. */
export function candidatesOf(gathered: Gathered): WireCandidate[] {
    if ('noneWithinMs' in gathered) throw new NoIceCandidatesError(gathered.noneWithinMs);
    return gathered.candidates;
}

/**
 * The ICE candidates `pc` gathers: all of them once gathering completes (the null candidate), or
 * those found when `patienceMs` is spent, waiting on for the first when there is none yet, until
 * `deadlineMs`. Listen before setting the local description, so no candidate is missed.
 */
export function gatherCandidates(pc: PeerConnectionLike, patienceMs: number, deadlineMs: number): Promise<Gathered> {
    const gathered: WireCandidate[] = [];
    return new Promise((resolve) => {
        let done = false;
        let impatient = false;
        const end = (result: Gathered): void => {
            if (done) return;
            done = true;
            clearTimeout(patience);
            clearTimeout(deadline);
            resolve(result);
        };
        const finish = (): void => end({ candidates: gathered });
        const patience = setTimeout(() => {
            impatient = true;
            if (gathered.length > 0) finish();
        }, patienceMs);
        const deadline = setTimeout(() => {
            if (gathered.length === 0) end({ noneWithinMs: deadlineMs });
        }, deadlineMs);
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
