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
        { atS: JOIN_AT_S, name: 'VPN on', make: () => net.vpnOn(COMPANY.MTU) },
        { atS: LEAVE_AT_S, name: 'VPN off', make: () => net.vpnOff() },
    ],
    callS: VPN_CALL_S,
});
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
    'steady-open': steady({}),
    'steady-only-443': steady({ ONLY_TCP_443: 1 }),
    'steady-only-443-rate-600': steady({ ONLY_TCP_443: 1, RATE_KBIT: 600 }),
    'steady-only-443-rate-1000': steady({ ONLY_TCP_443: 1, RATE_KBIT: 1000 }),
    'steady-loss-5': steady({ LOSS_PCT: 5 }),
    'steady-rate-300': steady({ RATE_KBIT: 300 }),
    'steady-rate-600': steady({ RATE_KBIT: 600 }),
    'steady-rate-1000': steady({ RATE_KBIT: 1000 }),
    'steady-rate-2000': steady({ RATE_KBIT: 2000 }),
    'steady-mtu-1280': steady({ MTU: 1280 }),
};

/** What an end can be: the installed agent with a page bound to it, or the agent inside the page. */
export const ENDS = ['installed', 'page'];
