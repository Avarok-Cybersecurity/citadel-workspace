/**
 * The VPN's words, one copy each (docs/plans/vpn/10-ui-ux.md). It says "server" and "relay", never
 * "exit node" or "hop", and never claims "anonymous" (17-decisions.md #12).
 */
import type { VpnStuck, VpnFailureReason, VpnStopReason, VpnRetryReason } from 'citadel-internal-service-wasm-client';

export const VPN_COPY = {
  section: 'VPN',
  summary: 'Send your internet traffic through a server your workspace or someone you trust provides.',
  title: 'VPN',
  what: (server: string): string => `Send this computer's internet traffic through ${server}.`,
  aServer: 'a server',
  handledBy: 'Handled by',
  automatic: 'Automatic',
  fromWorkspace: (workspace: string): string => `Servers from ${workspace}`,
  fromPeople: 'People who share their connection with you',
  offline: 'offline',
  routing: 'Routing',
  sendThrough: 'Send through the VPN',
  allTraffic: 'All traffic',
  onlyNetworks: 'Only these networks',
  networksEmpty: 'No networks yet. Add one, such as 10.0.0.0/8.',
  addNetwork: 'Add',
  networkLabel: 'Network',
  networkInvalid: 'Enter a network as an address and prefix, such as 10.0.0.0/8 or fd00::/8.',
  removeNetwork: (network: string): string => `Remove ${network}`,
  localNetwork: 'Reach devices on my local network',
  localNetworkWhy: 'Printers, casting and other devices at home or at work.',
  protection: 'Protection',
  killSwitch: 'Block internet if the VPN drops',
  killSwitchWhy: 'If the connection to the server drops, nothing leaves this computer until it is back.',
  killSwitchHold: (limit: string): string => `If Citadel stops or your workspace can't be reached, blocking ends after ${limit}.`,
  dns: 'DNS',
  dnsGranted: (resolvers: string): string => `The server's: ${resolvers}`,
  dnsNone: 'Shown once connected.',
  advanced: 'Advanced',
  path: 'Path',
  pathAutomatic: 'Automatic',
  pathDirect: 'Direct only',
  pathThrough: (relay: string): string => `Through ${relay}`,
  performance: 'Performance',
  balanced: 'Balanced',
  maxThroughput: 'Maximum throughput',
  maxThroughputWhy: 'Maximum throughput uses more processor and battery.',
  saved: (on: boolean): string => (on ? 'VPN is on' : 'VPN is off'),
  failed: 'Your VPN setting was not saved',
  readFailed: 'VPN settings could not be read.',
  tryAgain: 'Try again',
} as const;

/** What an offered server says it keeps (17-decisions.md #10). */
export const RECORDS_COPY = {
  counts: 'Keeps only how much data you use each day',
  connections: (days: number): string => `Keeps connection records for ${days} ${days === 1 ? 'day' : 'days'}`,
} as const;

/** 10 §10.3: why the switch cannot be used, one sentence and at most one action. */
export const BLOCKED_COPY = {
  noDevice: 'VPN needs the Citadel app on a computer.',
  noDeviceAction: 'Get the app',
  notBuilt: 'This version of the Citadel app has no VPN.',
  needsHelper: 'Citadel needs your permission to manage VPN connections.',
  notAllowed: "An administrator of this computer didn't allow it. Nothing was changed.",
  needsPackage: 'On Linux, VPN needs the installed Citadel package (.deb).',
  linuxTooOld: (running: string): string => `VPN needs Linux 5.7 or newer. This computer runs Linux ${running}.`,
  helperOutdated: 'VPN support needs updating.',
  helperInUse: 'VPN support is in use by another account on this computer.',
  allow: 'Allow…',
  update: 'Update',
  retryHelper: 'Try again',
  notOffered: (workspace: string): string => `${workspace} does not offer a VPN server.`,
  notOfferedAdmin: 'Add one in Network settings.',
  asking: (workspace: string): string => `Checking whether ${workspace} offers VPN…`,
  unanswered: (workspace: string): string => `${workspace} did not say whether it offers VPN.`,
  askAgain: 'Try again',
  openNetwork: 'Open Network',
  terms: 'Accept the updated terms to use VPN.',
  onElsewhere: 'VPN is on through another account.',
} as const;

/** The workspace's server has no VPN: it is older than VPN, or was built without it (lib/vpn/server-vpn.ts). */
export const NO_SERVER_VPN_COPY = {
  plain: "This workspace's server doesn't allow VPN.",
  member: "This workspace's server doesn't allow VPN. An admin may need to update it.",
  updateIt: "This workspace's server doesn't allow VPN. Update the workspace server to use it.",
  notBuilt: "VPN is not available on this workspace's server yet.",
  hosted: "VPN isn't available on this workspace yet.",
} as const;

/** 10 §10.4: one pill, one sentence. */
export const STATE_COPY = {
  waiting: 'Waiting',
  waitingPermission: 'Approve Citadel in System Settings to continue.',
  connecting: 'Connecting…',
  connectingTo: (server: string): string => `Connecting to ${server}.`,
  connected: 'Connected',
  through: (server: string, rttMs: number | null): string => (rttMs === null ? `Through ${server}.` : `Through ${server}. ${rttMs} ms.`),
  nowThrough: (relay: string): string => `Now through ${relay}.`,
  nowDirect: 'Now direct.',
  reconnecting: 'Reconnecting…',
  healing: (attempt: number, seconds: number): string => `Reconnecting (attempt ${attempt}, next try in ${seconds}s). Internet is paused.`,
  changing: (server: string, next: string | null): string => `${server} stopped. Trying ${next ?? 'another server'}.`,
  blocked: 'Blocked',
  blockedWhy: 'Internet is blocked until the VPN reconnects.',
  paused: (left: string): string => `Paused ${left}`,
  pausedWhy: 'VPN and blocking are paused.',
  off: 'Off',
  limited: 'Limited',
  limitedWhy: (server: string): string => `You have reached ${server}'s limit.`,
  signIn: 'This network needs you to sign in first.',
  overlap: (server: string): string => `${server}'s addresses overlap with your local network. Some local devices may be unreachable.`,
  announce: (pill: string, sentence: string | null): string => (sentence === null ? `VPN: ${pill}` : `VPN: ${pill}. ${sentence}`),
} as const;

export const STOP_COPY: Readonly<Record<VpnStopReason, (server: string, workspace: string) => string>> = {
  NoLongerOffered: (server: string): string => `${server} is not available right now.`,
  NoDatagramPath: (): string => 'This network blocks the kind of connection the VPN needs.',
  PathTooNarrow: (): string => 'This network cannot carry the VPN\'s packets whole.',
  NotForYou: (_server: string, workspace: string): string => `${workspace} no longer gives your role VPN access.`,
  RelayRuleClosed: (server: string, workspace: string): string => `Only a relay reaches ${server}, and ${workspace} does not send VPN through relays.`,
  WorkspaceAway: (_server: string, workspace: string): string => `${workspace} could not be reached for too long, so the VPN turned off. Your traffic goes out without it.`,
  ExitUnreachable: (server: string): string => `${server} could not be reached for too long, so the VPN turned off. Your traffic goes out without it.`,
  ServerHasNoVpn: (_server: string, workspace: string): string => `${workspace}'s server has no VPN.`,
  ServerChanged: (): string => 'This server\'s details changed. Ask your workspace admin.',
};

/** Why a tunnel that is retrying waits, beyond a lost connection (VpnState::Reconnecting.because). */
export const RETRY_COPY: Readonly<Record<VpnRetryReason, (server: string) => string>> = {
  RelayMayNotCarry: (server: string): string => `The relay that reaches ${server} right now cannot carry VPN.`,
  CouldNotCheck: (server: string): string => `${server} could not check your access right now.`,
  VolunteerNotRelaying: (server: string): string => `The member relaying to ${server} has turned VPN relay off.`,
  ServerAway: (): string => 'Reconnecting to your workspace. The VPN comes back on its own.',
};

/** The actions a state offers. Each is a button only where a request carries it (state.ts). */
export const ACTION_COPY = {
  turnOff: 'Turn VPN off',
  cancel: 'Cancel',
  chooseAnother: 'Choose another',
  tryAgain: 'Try again',
  pause: 'Pause for 5 minutes',
  resume: 'Resume now',
  continue: 'Continue',
  openSystemSettings: 'Open System Settings',
} as const;

/** 10 §10.7: a server the workspace added after this account agreed, announced before it is ever picked. */
export const NEW_SERVER_COPY = {
  title: 'Your workspace added a VPN server',
  allow: (label: string): string => `Allow ${label}`,
  notYet: 'Not allowed yet',
} as const;

/** Whether the tunnel carries IPv6 too, once one is up. */
export const FAMILIES_COPY = {
  title: 'IPv6',
  Both: 'Carried through the VPN, like IPv4.',
  Ipv4WithIpv6Blocked: (server: string): string => `${server} has no IPv6, so this computer's IPv6 is blocked while connected.`,
} as const;

/** 10 §10.3: what VPN support could not put back after an earlier tunnel. Only Rules leaves the internet blocked. */
export const STUCK_COPY: Readonly<Record<VpnStuck, string>> = {
  Device: 'VPN support could not close its network device. It keeps trying.',
  Route: 'VPN support could not remove a route. It keeps trying.',
  Dns: 'VPN support could not put back your DNS settings. It keeps trying.',
  Rules: 'VPN support could not remove its firewall rules, so the internet is still blocked.',
  Journal: 'VPN support could not clear its own record. It keeps trying.',
  Tool: 'VPN support could not run a system tool it needs.',
};

/** Said after every stuck sentence: the rules live only in the kernel, and the next start undoes rather than holds. */
export const STUCK_RESTART: string = 'If it stays, restart your computer.';

/** A refused request, said as what to do. */
export function failureSentence(reason: VpnFailureReason, workspace: string): string {
  if (typeof reason === 'object' && 'LinuxTooOld' in reason) return BLOCKED_COPY.linuxTooOld(`${reason.LinuxTooOld.major}.${reason.LinuxTooOld.minor}`);
  if (typeof reason === 'object') return 'HelperRecoveryFailed' in reason ? `${STUCK_COPY[reason.HelperRecoveryFailed.at]} ${STUCK_RESTART}` : BLOCKED_COPY.onElsewhere;
  switch (reason) {
    case 'NotYourSession': return 'This window is not signed in to that account. Reload it to continue.';
    case 'NotBuilt': return BLOCKED_COPY.notBuilt;
    case 'NoDevice': return BLOCKED_COPY.noDevice;
    case 'NeedsHelper': return BLOCKED_COPY.needsHelper;
    case 'HelperInUse': return BLOCKED_COPY.helperInUse;
    case 'HelperNotAllowed': return BLOCKED_COPY.notAllowed;
    case 'NeedsPackage': return BLOCKED_COPY.needsPackage;
    case 'NotOffered': return BLOCKED_COPY.notOffered(workspace);
    case 'NoConsent': return 'Confirm who will handle your traffic first.';
    case 'BadNetwork': return VPN_COPY.networkInvalid;
    case 'TermsNotAccepted': return BLOCKED_COPY.terms;
    case 'Unavailable': return 'The VPN cannot start on this computer right now. Try again in a moment.';
  }
}

/** 03 §3.7: shown once per subject, before first use. */
export const CONSENT_COPY = {
  workspaceTitle: (workspace: string): string => `Use ${workspace}'s VPN servers?`,
  workspace: (workspace: string): string =>
    `Your internet traffic will pass through servers chosen by ${workspace}'s admins. They can see which sites you connect to, not what you send to sites that use HTTPS.`,
  personTitle: (name: string): string => `Use ${name}'s connection?`,
  person: (name: string): string =>
    `Your internet traffic will pass through ${name}'s connection. ${name} can see which sites you connect to, not what you send to sites that use HTTPS. ${name} is not a server your workspace provides.`,
  confirm: 'Turn VPN on',
  cancel: 'Not now',
  given: 'You agreed that these may handle your traffic. You can take that back at any time.',
  withdrawWorkspace: (workspace: string): string => `Stop using ${workspace}'s VPN servers`,
  withdrawPerson: (name: string): string => `Stop using ${name}'s server`,
} as const;

/** 10 §10.8: Settings → Volunteer, the VPN relay row. */
export const VOLUNTEER_VPN_COPY = {
  title: 'VPN relay',
  what: 'Also forward VPN traffic for members of this workspace. It is heavier than chat and calls. You cannot read it, and it does not leave from your connection.',
  needsVolunteer: 'Turn on Volunteer Mode first.',
  limitsIntro: 'What VPN traffic may use of this connection, apart from the limits above.',
  total: 'VPN traffic: in all',
  perPeer: 'for any one person',
  unlimited: 'Unlimited',
  atMost: 'At most (Mbit/s)',
  invalid: 'Enter a speed above 0 Mbit/s.',
  perPeerAboveTotal: 'For any one person cannot be more than in all.',
  save: 'Save VPN limits',
} as const;

/** 10 §10.9: Settings → Network, the VPN servers card (admins). */
export const ADVERTISE_COPY = {
  title: 'VPN servers',
  intro: 'Choose which servers members may send their internet traffic through. Only the servers you advertise are offered.',
  advertise: 'Advertise to members',
  advertiseRow: (label: string): string => `Advertise ${label} to members`,
  runBy: (who: string): string => `Run by ${who}`,
  online: 'Online',
  offline: 'Offline',
  moveUp: (label: string): string => `Move ${label} up`,
  moveDown: (label: string): string => `Move ${label} down`,
  order: 'The order breaks ties when choosing.',
  shownTo: 'Shown to: roles with Use VPN.',
  roles: 'Roles',
  throughRelays: (hosted: boolean): string => `Allow VPN through ${hosted ? "Citadel's" : "this workspace's"} relays when nothing else connects`,
  throughRelaysWhy: (hosted: boolean): string => (hosted
    ? "Counts against your plan's relay allowance. Cloudflare's relay never carries VPN."
    : 'Uses the TURN servers you added.'),
  noOwnTurn: 'Add a TURN server of your own to send VPN through a relay.',
  hosted: "This workspace's own server cannot carry VPN traffic. Add a server you run.",
  empty: 'No VPN servers have joined this workspace yet.',
  readFailed: 'The VPN servers could not be read.',
  reading: 'Reading the VPN servers…',
  saveFailed: 'The VPN servers were not saved',
} as const;
