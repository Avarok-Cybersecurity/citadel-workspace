// What a listener missed, from the times frames arrived. Pure: times in, numbers out.

/** Arrivals in each whole second of [from, to). */
export function perSecond(arrivals, from, to) {
    const seconds = new Array(Math.ceil((to - from) / 1_000)).fill(0);
    for (const at of arrivals) if (at >= from && at < to) seconds[Math.floor((at - from) / 1_000)] += 1;
    return seconds;
}

/**
 * How many frames within WINDOW_MS end a silence. A lone frame flushed from an old route's queue is
 * not sound: a listener hears a click in the middle of nothing.
 */
const RETURNED_FRAMES = 5;
const WINDOW_MS = 500;

/**
 * The longest silence that ended after `change`, or had not ended by `end`: its length, when it
 * began relative to the change (negative by the frame before it), and whether frames came back.
 * `arrivals` is ascending.
 */
export function awayAfter(arrivals, change, end) {
    const heard = arrivals.filter((at) => at < end);
    const sound = heard.filter((at, i) => at <= change || steadyFrom(heard, i) || steadyUpTo(heard, i));
    let last = sound.filter((at) => at <= change).at(-1) ?? change;
    let longest = { longestMs: 0, startedMs: 0, back: true };
    const consider = (until, back) => {
        if (until - last > longest.longestMs) longest = { longestMs: until - last, startedMs: last - change, back };
        last = until;
    };
    for (const at of sound) if (at > change) consider(at, true);
    if (end - last > WINDOW_MS) consider(end, false);
    return longest;
}

/** Whether frame `i` starts, or ends, a run of RETURNED_FRAMES within WINDOW_MS. */
const steadyFrom = (heard, i) => heard[i + RETURNED_FRAMES - 1] - heard[i] <= WINDOW_MS;
const steadyUpTo = (heard, i) => heard[i] - heard[i - RETURNED_FRAMES + 1] <= WINDOW_MS;
