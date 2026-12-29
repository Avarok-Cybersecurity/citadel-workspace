// What happens to each call the lab runs. `a` is the person with the VPN. Times are seconds from
// the moment both ends had their media session.
import { net, OPEN, plan } from './plan.mjs';

/** Every home line: 10 ms each way, so two homes are some 40 ms apart, there and back. */
const HOME = { ...OPEN, DELAY_MS: 10 };
/** The company's exit: a tunnel's smaller packets, and the detour through the company. */
const COMPANY = { ...OPEN, DELAY_MS: 15, MTU: 1400 };
const JOIN_AT_S = 20;
const LEAVE_AT_S = 80;
const VPN_CALL_S = 140;
const STEADY_CALL_S = 45;

const vpnCall = (corp) => ({
    home: HOME,
    corp: { ...COMPANY, ...corp },
    changes: [
        { atS: JOIN_AT_S, name: 'VPN on', make: () => net.vpnOn('a', COMPANY.MTU) },
        { atS: LEAVE_AT_S, name: 'VPN off', make: () => net.vpnOff('a') },
    ],
    callS: VPN_CALL_S,
});
/** Changes on open networks, the last with a minute to come back in. */
const changing = (...changes) => ({ home: HOME, corp: COMPANY, changes, callS: changes.at(-1).atS + 60 });
/** One condition on a's home line, for the whole call. */
const steady = (home) => ({ home: { ...HOME, ...home }, corp: COMPANY, changes: [], callS: STEADY_CALL_S });

export const CASES = {
    'vpn-open': vpnCall({}),
    'vpn-no-udp': vpnCall({ UDP: 'off' }),
    'vpn-only-443': vpnCall({ ONLY_TCP_443: 1 }),
    /** The network stops passing UDP under the call, with no address or route changing. */
    'udp-blocked': {
        home: HOME,
        corp: COMPANY,
        changes: [
            { atS: JOIN_AT_S, name: 'UDP blocked', make: () => net.knobs(plan.NS_HOME_A, { ...HOME, UDP: 'off' }) },
            { atS: LEAVE_AT_S, name: 'UDP allowed', make: () => net.knobs(plan.NS_HOME_A, HOME) },
        ],
        callS: VPN_CALL_S,
    },
    'both-vpn': changing(
        { atS: JOIN_AT_S, name: 'VPN on, both', make: () => { net.vpnOn('a', COMPANY.MTU); net.vpnOn('b', COMPANY.MTU); } },
        { atS: LEAVE_AT_S, name: 'VPN off, both', make: () => { net.vpnOff('a'); net.vpnOff('b'); } },
    ),
    'vpn-and-back': changing(
        { atS: JOIN_AT_S, name: 'VPN on', make: () => net.vpnOn('a', COMPANY.MTU) },
        { atS: JOIN_AT_S + 3, name: 'VPN off 3 s later', make: () => net.vpnOff('a') },
    ),
    /** What a hears of the other starts again on waking: `away` counts from before the sleep. */
    'sleep-30': changing(
        { atS: JOIN_AT_S, name: 'a sleeps', make: () => net.asleep('sleeps') },
        { atS: JOIN_AT_S + 30, name: 'a wakes', make: () => net.asleep('wakes') },
    ),
    /** Nothing of the call's own path changes: nothing of the call may either. */
    'other-interface': changing(
        { atS: JOIN_AT_S, name: 'another interface comes', make: () => net.other('up') },
        { atS: JOIN_AT_S + 20, name: 'and goes', make: () => net.other('down') },
    ),
    'steady-open': steady({}),
    'steady-only-443': steady({ ONLY_TCP_443: 1 }),
    'steady-loss-5': steady({ LOSS_PCT: 5 }),
    'steady-rate-1000': steady({ RATE_KBIT: 1000 }),
    'steady-mtu-1280': steady({ MTU: 1280 }),
};

/** What an end can be: the installed agent with a page bound to it, or the agent inside the page. */
export const ENDS = ['installed', 'page'];
