/**
 * Keeping the standby current while the installed agent is the writer
 * (citadel-internal-service docs/AGENT-HANDOVER.md, "Agent to browser"): `mirrorInstalledAgent`
 * at a fixed interval, shorter than the lease each mirror renews, so the lease lapses only when
 * mirrors stop. A write the agent makes between two mirrors is lost if it dies before the next;
 * the interval bounds that loss.
 *
 * The caller (the page's agent selector) starts it once the installed agent has the accounts, and
 * stops it before it closes the standby. Deciding to take over when the lease lapses
 * stays the caller's: this only mirrors and says how each mirror went.
 */
import { mirrorInstalledAgent, type HandoverPort, type Mirrored } from './handover.js';

/** All explicit: the interval must be shorter than the lease it renews. */
export interface MirrorSchedule {
    /** The first mirror's delay: 0 where none was made yet, `intervalMs` after one that landed. */
    readonly firstAfterMs: number;
    readonly intervalMs: number;
    readonly leaseTtlMs: bigint;
}

/** One mirror: the lease it renewed and what it left as it was, or why it failed. */
export type MirrorResult = Mirrored | { readonly error: unknown };

/** The page's timer (`setTimeout`/`clearTimeout`), passed in so the schedule is testable. */
export interface MirrorTimer {
    set(run: () => void, ms: number): unknown;
    clear(handle: unknown): void;
}

export interface Mirroring {
    /** The next mirror now, or as soon as the one under way settles. */
    soon(): void;
    /** No further mirror starts, and one in flight reports nothing. */
    stop(): void;
}

/**
 * Mirrors every `schedule.intervalMs`, one at a time: the next is scheduled only once this one
 * settles, so a slow agent stretches the gap rather than stacking mirrors. Each result goes to
 * `onMirror`, failures included; the schedule keeps going until `stop`.
 */
export function startMirroring(
    installed: HandoverPort,
    standby: HandoverPort,
    schedule: MirrorSchedule,
    onMirror: (result: MirrorResult) => void,
    timer: MirrorTimer,
): Mirroring {
    const { firstAfterMs, intervalMs, leaseTtlMs } = schedule;
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
        throw new RangeError(`the mirror interval must be a positive whole number of ms, not ${intervalMs}`);
    }
    if (!Number.isSafeInteger(firstAfterMs) || firstAfterMs < 0 || firstAfterMs > intervalMs) {
        throw new RangeError(`the first mirror must come within the interval, not after ${firstAfterMs} ms`);
    }
    if (BigInt(intervalMs) >= leaseTtlMs) {
        throw new RangeError(`the mirror interval (${intervalMs} ms) must be shorter than the lease it renews (${leaseTtlMs} ms)`);
    }
    let stopped = false;
    let pending: unknown = null;
    let again = false;

    const mirrorOnce = async (): Promise<void> => {
        pending = null;
        again = false;
        let result: MirrorResult;
        try {
            result = await mirrorInstalledAgent(installed, standby, leaseTtlMs);
        } catch (error) {
            result = { error };
        }
        if (stopped) return;
        pending = timer.set(next, again ? 0 : intervalMs);
        onMirror(result);
    };
    function next(): void {
        mirrorOnce().catch((error: unknown) => {
            // Only `onMirror` can throw here; the schedule is already set, so mirroring goes on.
            console.error('[mirror] the caller failed handling a mirror result', error);
        });
    }

    pending = timer.set(next, firstAfterMs);
    return {
        soon() {
            if (stopped) return;
            again = true;
            if (pending === null) return;
            timer.clear(pending);
            pending = timer.set(next, 0);
        },
        stop() {
            stopped = true;
            if (pending !== null) timer.clear(pending);
            pending = null;
        },
    };
}
