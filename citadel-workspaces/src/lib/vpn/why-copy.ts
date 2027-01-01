/** Why a tunnel stopped, and why it waits: one sentence each, in the page's words. */
import type { VpnRetryReason, VpnStopReason } from 'citadel-internal-service-wasm-client';
import { RECORDS_COPY } from './records-copy';
import type { KeyWait } from './server-key-copy';

/** The agent went silent with the kill switch off, and the helper put everything back. */
export function agentSilent(onlyNetworks: boolean): string {
  const outside: string = onlyNetworks ? 'Traffic for the networks you chose leaves without the VPN.' : 'Your traffic leaves without the VPN.';
  return `The Citadel Agent did not respond for a while, so the VPN was turned off. ${outside}`;
}

/** Said after the reasons in `LEFT_OUTSIDE`, and only where the helper confirmed that nothing is blocked. */
export const GOES_OUTSIDE: string = 'Your traffic goes out without it.';
export const LEFT_OUTSIDE: ReadonlySet<VpnStopReason> = new Set<VpnStopReason>(['WorkspaceAway', 'CouldNotStart', 'NoDatagramPath', 'NothingInForce']);

export const STOP_COPY: Readonly<Record<Exclude<VpnStopReason, 'AgentSilent' | 'WorkspaceKeyChanged'>, (server: string, workspace: string) => string>> = {
  NoLongerOffered: (server: string): string => `${server} is not available right now.`,
  NoDatagramPath: (): string => 'This network blocks the kind of connection the VPN needs.',
  PathTooNarrow: (): string => 'This network cannot carry the VPN\'s packets whole.',
  NotForYou: (_server: string, workspace: string): string => `${workspace} no longer gives your role VPN access.`,
  RelayRuleClosed: (server: string, workspace: string): string => `Only a relay reaches ${server}, and ${workspace} does not send VPN through relays.`,
  WorkspaceAway: (_server: string, workspace: string): string => `${workspace} can't be reached, so the VPN is off until it is back.`,
  ServerHasNoVpn: (_server: string, workspace: string): string => `${workspace}'s server has no VPN.`,
  CouldNotStart: (server: string): string => `${server} did not answer, so the VPN did not start.`,
  ExitStopped: (server: string): string => `${server} stopped providing VPN.`,
  NothingInForce: (): string => 'The VPN stopped on this computer, and Citadel could not find out why.',
  HelperRefused: (): string => 'VPN support on this computer refused the connection.',
  GrantUnusable: (server: string): string => `This computer cannot use the addresses ${server} gave it.`,
  WouldLoop: (server: string): string => `${server} sends its own traffic through this computer, so this computer cannot use its VPN at the same time.`,
  WorkspaceTooOld: (server: string, workspace: string): string => `${workspace}'s server is too old to confirm you to ${server}. Ask your workspace admin to update it.`,
  ServerTooOld: (server: string): string => `The Citadel Agent on ${server} is too old to share its VPN with you. It needs an update.`,
  ServerChanged: (): string => 'This server\'s details changed. Ask your workspace admin.',
  KeepsMoreRecords: RECORDS_COPY.nowKeepsMore,
  CannotRecord: RECORDS_COPY.couldNotWrite,
};

/** Why a tunnel that is retrying waits, beyond a lost connection (VpnState::Reconnecting.because). */
export const RETRY_COPY: Readonly<Record<Exclude<VpnRetryReason, KeyWait>, (server: string) => string>> = {
  RelayMayNotCarry: (server: string): string => `The relay that reaches ${server} right now cannot carry VPN.`,
  CouldNotCheck: (server: string): string => `${server} could not check your access right now.`,
  VolunteerNotRelaying: (server: string): string => `The member relaying to ${server} has turned VPN relay off.`,
  ServerAway: (): string => 'Reconnecting to your workspace. The VPN comes back on its own.',
  HelperLost: (): string => 'VPN support on this computer stopped. The VPN comes back once it answers.',
};
