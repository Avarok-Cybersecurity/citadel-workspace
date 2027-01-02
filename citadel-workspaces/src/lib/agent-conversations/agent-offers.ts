/**
 * What the agent offers this browser: its names here and in the greeting, in one table, so the
 * leader's reading of the greeting and a follower's reading of the leader cannot name different ones.
 */
import type { ServiceConnectionAccepted, VpnSupport } from 'citadel-internal-service-wasm-client';
import { SUPERVISES_P2P_CAPABILITY } from '@/types/agent-supervisor';
import { greetingVpn } from '../vpn/greeting';

/** What the leader's agent said it does for this browser, read off its greeting (`ServiceConnectionAccepted`). */
export interface AgentOffers {
  /** The agent dials and heals peer links itself (types/agent-supervisor.ts). */
  supervisesP2p: boolean;
  /** The agent stages a browser file in chunks (`StageUploadChunk`); else inline only, 16 MiB. */
  stagesUploads: boolean;
  /** Whether the agent can open a file dialog on this machine (`native_picker`). */
  nativePicker: boolean;
  /** The agent takes this window's console lines into its opt-in diagnostic logs (`browser_console`). */
  takesConsole: boolean;
  /** The agent answers Citadel apps' requests (`apps`: AppFetch, AppKv, IhttpSend). */
  servesApps: boolean;
  /** The agent keeps the account's scratchpad and sends none of it (`notes_to_self`; lib/scratchpad). */
  notesToSelf: boolean;
  /** The agent reads a linked page for its card, and carries cards with messages (`link_previews`; lib/chat/link-card). */
  linkPreviews: boolean;
  /** The agent reads the computer it runs on, for the About page (`machine_stats`; lib/about). */
  readsMachine: boolean;
  /** The agent's VPN support (`vpn` here and in the greeting; lib/vpn/greeting.ts); null from one built without VPN. */
  vpn: VpnSupport | null;
}

/** The offers that are a yes or a no. */
type YesNoOffer = Exclude<keyof AgentOffers, 'vpn'>;

/** What the leader tells a follower: its agent's capabilities, and `noticesHeard` as it stands. */
export type LeaderAnswer = AgentOffers & { noticesHeard: boolean; appNotices: boolean };

/** Each yes-or-no offer's field in the greeting (`ServiceConnectionAccepted`). */
export const OFFERED_AS: Readonly<Record<YesNoOffer, keyof ServiceConnectionAccepted>> = {
  supervisesP2p: SUPERVISES_P2P_CAPABILITY,
  stagesUploads: 'stages_uploads',
  nativePicker: 'native_picker',
  takesConsole: 'browser_console',
  servesApps: 'apps',
  notesToSelf: 'notes_to_self',
  linkPreviews: 'link_previews',
  readsMachine: 'machine_stats',
};

/** The offers `said` makes, each under its name in `names`, or its own without one. Only `true` is a yes: an older agent, or an older leader tab, says nothing. */
export function offersIn(said: Readonly<Record<string, unknown>>, names: Readonly<Record<string, string>> | null): AgentOffers {
  const yesNo: Record<YesNoOffer, boolean> = Object.fromEntries(Object.entries(OFFERED_AS).map(([offer]: [string, string]): [string, boolean] => [offer, said[names?.[offer] ?? offer] === true])) as Record<YesNoOffer, boolean>;
  return { ...yesNo, vpn: __VPN__ ? greetingVpn({ vpn: said.vpn }) : null };
}
