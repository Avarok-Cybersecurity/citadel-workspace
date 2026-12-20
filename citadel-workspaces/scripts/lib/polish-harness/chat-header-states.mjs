/**
 * Every state of the direct chat header's status line in the approved design, as plain data: the
 * header's inputs, and what the line must then say. Shared by the scenarios (which render it) and
 * the checks (which measure it), so the two cannot list different states. Presence statuses are
 * MessagingLayerType's string values.
 */
const MINE = 'k7q2-m9xd-4hpt-z3wa';
const PINNED = 'b8re-2nvc-q6ly-t1ok';
export const VERIFIED = { own: MINE, pinned: PINNED, pending: null };
const UNVERIFIED = { own: MINE, pinned: null, pending: null };
const CHANGED = { own: MINE, pinned: PINNED, pending: 'w5sj-x0fu-e7gm-r4ci' };
/** @type {import('@/types/ice-servers').PeerPathReport} */
const RELAYED = { path: 'server_relay', upgrading: true };
const presence = (status, extra = {}) => ({ status, lastUpdate: 0, ...extra });

export const PEER = 'Alejandro Torres';
/** @type {import('@/lib/p2p').PeerPresence} */
export const ONLINE = presence('Online');
/** @type {import('@/types/ice-servers').PeerPathReport} */
export const DIRECT = { path: 'direct', upgrading: false };

/** scenario -> [header inputs over the defaults, [presence word, route word or null, chip tone, typing]]
 * @type {Record<string, [Record<string, unknown>, [string, string | null, string, boolean]]>} */
export const CHAT_HEADER_STATES = {
  'chat-header-verified-direct': [{}, ['Online', 'Direct', 'safe', false]],
  'chat-header-unverified-relayed': [{ route: RELAYED, view: UNVERIFIED }, ['Online', 'Relayed', 'neutral', false]],
  'chat-header-reconnecting': [{ supervisor: 'healing' }, ['Online', 'Reconnecting…', 'safe', false]],
  'chat-header-away': [{ presence: presence('Away'), route: RELAYED }, ['Away', 'Relayed', 'safe', false]],
  'chat-header-offline': [{ presence: presence('Offline'), connected: false }, ['Offline', 'Not connected', 'safe', false]],
  // Connected, no path report yet: the chip stays, and says so, rather than vanishing.
  'chat-header-measuring': [{ route: null }, ['Online', 'Measuring…', 'safe', false]],
  'chat-header-custom': [{ presence: presence('CustomState', { customText: 'In a meeting', customColor: '#8b5cf6' }) }, ['In a meeting', 'Direct', 'safe', false]],
  'chat-header-paused': [{ paused: true, connected: false }, ['Paused', 'Not connected', 'safe', false]],
  'chat-header-typing': [{ typing: true }, ['Online', 'Direct', 'safe', true]],
  'chat-header-key-changed': [{ view: CHANGED }, ['Online', 'Direct', 'alert', false]],
  'chat-header-long-name': [{ name: 'Alejandro Maximiliano de la Santísima Trinidad Torre y Fernández-Villaverde de Montenegro y Castellanos del Río Grande, Duque de Alba de Tormes y Marqués de la Ensenada de San Sebastián' }, ['Online', 'Direct', 'safe', false]],
};
