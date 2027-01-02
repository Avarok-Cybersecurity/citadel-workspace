/**
 * What a scenario's start bar is told that the page would tell it: a call, the VPN and who else is
 * looking, as the address asks (`&call`, `&vpn=on|reconnecting|blocked`, `&seen=screen`), and how many desktops there are. The
 * bar, its model and its stylesheets are the shipped ones; only these readings are made up.
 */
import { useMemo } from 'react';

const asked = () => new URLSearchParams(window.location.search);
/** Where the stage keeps the chosen start bar: a record of its own, as on a device. */
export const START_BAR_KEY = 'k7#start-bar';

export const BAR_PORTS = {
  /** `&call`: a call that has run 12:48; `&call=late`: one nobody here saw begin. Going back to it is written on the page for a check to read. */
  useCall: () => useMemo(() => (asked().has('call')
    ? { reading: { elapsed: asked().get('call') === 'late' ? null : '12:48', with: ['Mara Okafor', 'Jon Bell'] }, back: () => { document.documentElement.dataset.deskCall = 'back'; } }
    : null), []),
  useVpn: () => useMemo(() => { const state = asked().get('vpn'); return state === null ? null : { state: /** @type {import('@/lib/desktop/bars/bar-status').VpnState} */ (state), open: asked().has('vpnOpens') ? () => { document.documentElement.dataset.deskVpn = 'open'; } : null }; }, []),
  /** `&seen=screen|view|keyboard|recording`: somebody else sees this desktop, that way. */
  useSeeing: () => useMemo(() => { const way = asked().get('seen'); return way === null ? [] : [/** @type {import('@/lib/desktop/seen-by-others').Seeing} */ (way)]; }, []),
};

const NAMES = ['Incident desk', 'Design studio', 'Desktop 1', 'Desktop 2', 'Desktop 3'];
/** The first is the scenario's own; the others are told of and cannot be gone to. @param {number} count @param {boolean} shared */
export const stageDesks = (count, shared) => NAMES.slice(0, count).map((name, i) => (i === 0
  ? { id: 'room', name, temporary: false, place: 'room', shared }
  : { id: `other:${i}`, name, temporary: i > 1, place: i === 1 ? 'studio' : null, shared: false }));
