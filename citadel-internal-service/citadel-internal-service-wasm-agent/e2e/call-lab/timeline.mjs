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

/** The value `share` of the way up `sorted`. */
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];

/**
 * What became of the frames sent in [from, to): `sentAt[n]` is when frame n was given to the
 * sender's agent, `came` when each arrival was and which frame it was. A frame that came twice
 * counts once, by its first arrival.
 */
export function delivery(came, sentAt, from, to) {
    const first = new Map();
    came.number.forEach((n, i) => { if (!first.has(n)) first.set(n, came.at[i]); });
    const sent = sentAt.map((when, n) => ({ when, n })).filter(({ when }) => when >= from && when < to);
    const delays = sent.filter(({ n }) => first.has(n)).map(({ when, n }) => first.get(n) - when).sort((x, y) => x - y);
    const delayMs = delays.length === 0 ? null : { median: at(delays, 0.5), p95: at(delays, 0.95), max: delays.at(-1) };
    return { sent: sent.length, arrived: delays.length, lost: sent.length - delays.length, delayMs };
}
