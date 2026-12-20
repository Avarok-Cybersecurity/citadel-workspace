/** Volunteer Mode's words, one copy each (VOLUNTEER-RELAY.md §4). */
import type { PeerRelayConsent, VolunteerStopReason } from 'citadel-internal-service-wasm-client';

export const VOLUNTEER_COPY = {
  title: 'Volunteer Mode',
  what: 'Help peers having trouble connecting use your connection to them to help connect through.',
  privacy: "Your device forwards encrypted traffic it cannot read. Peers using you will see your name, and you'll see who you're helping connect.",
  cannot: 'Volunteer Mode needs the Citadel app on a computer.',
  background: 'Relaying pauses while this tab is in the background.',
  calls: 'Help with calls (uses more bandwidth)',
  stop: 'Stop now',
  recent: 'Recent',
  idle: 'Not helping anyone right now',
  helping: (n: number, forwarded: string): string => `Helping ${n} ${n === 1 ? 'peer' : 'peers'} now · ${forwarded} forwarded`,
  saved: (on: boolean): string => (on ? 'Volunteer Mode is on' : 'Volunteer Mode is off'),
  failed: 'Your Volunteer Mode setting was not saved',
  started: (a: string, b: string): string => `Started helping ${a} ↔ ${b}`,
  stopped: (a: string, b: string, why: string, amount: string): string => `Stopped helping ${a} ↔ ${b}: ${why} · ${amount}`,
} as const;

/** Settings → Volunteer: its name in the list, its sub-tabs, and the lines that are only there. */
export const VOLUNTEER_PAGE_COPY = {
  section: 'Volunteer',
  summary: 'Lend your connection to peers who cannot reach each other directly, within limits you set.',
  general: 'General',
  network: 'Network',
  compute: 'Compute',
  scopeTitle: 'Who you help',
  scope: 'Members of this workspace you and they are both connected to',
  tunnels: (open: number, limit: number): string => `${open} of ${limit}`,
  tunnelsTitle: 'Active tunnels',
  relayingNow: 'Relaying now',
  compute_soon: 'Decentralized & Distributed AI Coming Soon!',
  linkFromPrivacy: 'Volunteer Mode settings',
  linkLead: 'To help others connect through you, see',
} as const;

/** The Network tab's limits: in all, and for any one peer. */
export const LIMITS_COPY = {
  intro: 'What volunteering may use of your connection. A tunnel counts against both peers it connects.',
  totalBandwidth: 'Total bandwidth (Mbit/s)',
  peerBandwidth: 'Bandwidth for any one peer (Mbit/s)',
  totalTunnels: 'Total tunnels',
  peerTunnels: 'Tunnels for any one peer',
  save: 'Save limits',
  reset: 'Reset to defaults',
  invalid: (max: string): string => `Enter a number from the smallest step up to ${max}`,
} as const;

export const STOP_REASON_COPY: Readonly<Record<VolunteerStopReason, string>> = {
  peer_done: 'they finished or found a better path',
  idle: 'nothing crossed it for a while',
  you_stopped: 'you stopped volunteering',
  link_lost: 'your connection to one of them was lost',
  other: 'it was closed',
};

export const CONSENT_COPY = {
  title: 'Connect through volunteers',
  why: "If a direct connection isn't possible, a workspace member you're both connected to can carry your encrypted traffic. They can't read it, but they will know you two are talking.",
  choices: {
    workspace: { label: 'Volunteers in my workspace', hint: 'Recommended when a direct connection fails' },
    never: { label: 'Never', hint: 'Use the workspace server or a relay instead' },
  } satisfies Record<PeerRelayConsent, { label: string; hint: string }>,
} as const;

/** "41 MB", "3.1 MB", "820 KB": a forwarded amount, for a person. */
export function amountCopy(bytes: bigint): string {
  const n: number = Number(bytes);
  if (n >= 1_000_000) return `${n >= 10_000_000 ? Math.round(n / 1_000_000) : (n / 1_000_000).toFixed(1)} MB`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} KB`;
  return `${n} B`;
}
