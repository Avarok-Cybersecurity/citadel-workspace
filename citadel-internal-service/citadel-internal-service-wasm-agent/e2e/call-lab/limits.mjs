// What a listener may miss after each change of the network, and the judge that holds a call to it.
// A limit is what was measured with room for a slow run; one above the goal says why.

/** Where all of this is meant to get. */
export const GOAL = { soundMs: 1_000, pictureMs: 2_000 };
/** From connecting to a path of the pair's own, over any network of the lab: the goal itself. */
const CONNECT_MS = 5_000;
/** From placing a call on a connected pair to a media session on both ends. */
const OPENS_MS = 1_000;

const within = (ms, why) => ({ sound: ms, picture: ms, why });
/** The call's own route does not change, so nothing may be missed but a frame or two. */
const UNTOUCHED = { sound: 500, picture: 500 };
const ASLEEP = { unjudged: 'a machine that stands still hears nothing' };
const CUT_SHORT = { unjudged: 'the next change comes before this one is over' };

const NEXT_ROUTE = 'the route went with the old network: meeting the peer over the server and opening the next one takes 1.5 to 2.5 s';
const SPARE = 'silence is taken for a dead route after 0.7 s, and the spare route is heard 0.2 s later';
const WAKING = 'a machine that wakes finds its route gone, or an answer to it, within 1.8 to 3.4 s';
const BROWSER = 'a browser goes over to a path found anew only 1.6 to 2.9 s after it was looked for, or a new connection is opened then';
const OWN_NETWORK = `a page is told nothing of its network's change: 0.8 s of silence, then its server link is reopened, and ${BROWSER}`;

const each = (names, limit) => Object.fromEntries(names.map((name) => [name, limit]));
/** The limits of a pair in all cases, from those of its kinds of change. */
const pair = ({ on, off, blocked, bothOn, bothOff, briefly, back, wakes }) => ({
    ...each(['vpn-open', 'vpn-no-udp', 'vpn-only-443'], { 'VPN on': on, 'VPN off': off }),
    'udp-blocked': { 'UDP blocked': blocked, 'UDP allowed': UNTOUCHED },
    'both-vpn': { 'VPN on, both': bothOn, 'VPN off, both': bothOff },
    'vpn-and-back': { 'VPN on': briefly, 'VPN off 3 s later': back },
    'vpn-and-back-opening': { 'VPN on': briefly, 'VPN off while the new connection opens': back },
    'sleep-30': { 'a sleeps': ASLEEP, 'a wakes': wakes },
    'other-interface': { 'another interface comes': UNTOUCHED, 'and goes': UNTOUCHED },
});

export const LIMITS = {
    'installed-installed': pair({
        on: within(3_500, NEXT_ROUTE), off: within(2_500, NEXT_ROUTE), blocked: within(1_500, SPARE),
        bothOn: within(3_500, NEXT_ROUTE), bothOff: within(2_500, NEXT_ROUTE),
        briefly: CUT_SHORT, back: within(2_500, NEXT_ROUTE), wakes: within(3_000, WAKING),
    }),
    'installed-page': pair({
        on: within(4_500, BROWSER), off: within(4_000, BROWSER), blocked: within(7_500, BROWSER),
        bothOn: within(5_000, BROWSER), bothOff: within(5_000, BROWSER),
        briefly: CUT_SHORT, back: within(4_000, BROWSER), wakes: within(4_500, WAKING),
    }),
    'page-installed': pair({
        on: within(7_000, OWN_NETWORK), off: within(5_500, OWN_NETWORK), blocked: within(6_000, OWN_NETWORK),
        bothOn: within(6_000, OWN_NETWORK), bothOff: within(4_000, OWN_NETWORK),
        briefly: CUT_SHORT, back: within(7_500, OWN_NETWORK), wakes: within(4_500, WAKING),
    }),
    'page-page': pair({
        on: within(7_000, OWN_NETWORK), off: within(5_500, OWN_NETWORK), blocked: within(6_500, OWN_NETWORK),
        bothOn: within(6_500, OWN_NETWORK), bothOff: within(4_000, OWN_NETWORK),
        briefly: CUT_SHORT, back: within(7_500, OWN_NETWORK), wakes: within(4_500, WAKING),
    }),
};

/** On a steady line of these a call between installed apps stays direct and keeps its sound: a relay is no wider. */
export const HOLDS = {
    'steady-rate-1000': { soundLost: 0.02 },
    /** The line itself loses 5 %. */
    'steady-loss-5': { soundLost: 0.08 },
};
/** 95 of 100 sound frames come within this. */
const SOUND_P95_MS = 250;
/** Of what a's line carries of the call: a standby kept warm is less than this. */
const RELAY_SHARE = 0.05;

function steadyFindings({ missed, wire }, { soundLost }) {
    const over = [];
    const carried = (way) => wire.reduce((sum, second) => sum + second[way].out + second[way].in, 0);
    const relayed = carried('relay') / (carried('relay') + carried('peer'));
    if (!(relayed <= RELAY_SHARE)) over.push(`a relay carried ${(relayed * 100).toFixed(1)} % of the call, over ${RELAY_SHARE * 100}`);
    for (const { listener, sent, lost, delayMs } of missed.filter(({ track }) => track === 'audio')) {
        if (!(lost / sent <= soundLost)) over.push(`${listener} misses ${lost} of ${sent} sound frames, over ${soundLost * 100} %`);
        if (delayMs !== null && delayMs.p95 > SOUND_P95_MS) over.push(`${listener} hears sound ${delayMs.p95} ms late (95 of 100), over ${SOUND_P95_MS}`);
    }
    return over;
}

/**
 * What of `result` (run-call.mjs) is over its limit, in words; empty when all is within. For calls
 * between two ends of one version.
 */
export function judge({ case: name, a, b, connectMs, opensMs, missed, wire }) {
    const over = [];
    if (connectMs === null) over.push('the pair never had a path of its own');
    else if (connectMs > CONNECT_MS) over.push(`connecting took ${connectMs} ms, over ${CONNECT_MS}`);
    if (opensMs > OPENS_MS) over.push(`the call took ${opensMs} ms to open, over ${OPENS_MS}`);
    if (a === 'installed' && b === 'installed' && HOLDS[name] !== undefined) over.push(...steadyFindings({ missed, wire }, HOLDS[name]));
    for (const { listener, track, away } of missed) for (const { change, longestMs, startedMs, back } of away) {
        const limit = LIMITS[`${a}-${b}`][name]?.[change];
        if (limit === undefined) throw new Error(`no limit for ${change} of ${name}, ${a} to ${b}`);
        if (limit.unjudged !== undefined) continue;
        const allowed = track === 'audio' ? limit.sound : limit.picture;
        // From the change on: a machine that wakes has heard nothing since it slept.
        const missedMs = longestMs + Math.min(startedMs, 0);
        const said = `${listener} misses ${track} for ${missedMs} ms after ${change}, over ${allowed}`;
        if (!back) over.push(`${said}: it did not come back`);
        else if (missedMs > allowed) over.push(said);
    }
    return over;
}
