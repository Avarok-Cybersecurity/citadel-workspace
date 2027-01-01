/**
 * Each capability as the consent screen words it, its risk, and the permission an installer must
 * hold to grant it -- the last mirrors `required_installer_permission`
 * (server-kernel/src/kernel/apps/rules.rs), which is the control; the UI only says in advance
 * what the server would refuse. A Record over the closed `Capability` union, so a capability
 * added to the protocol does not compile here until it is worded.
 */
import type { Capability } from 'citadel-workspace-client-ts';
import { Permission } from '@/lib/permissions-service/types';
import { CAPABILITIES, CAPABILITY_GRANT } from './sdk/generated/GrantTable';

export type Risk = 'low' | 'medium' | 'high' | 'critical';

export interface CapabilityCopy {
  label: string;
  risk: Risk;
  installerNeeds: Permission;
  /** What the label cannot say in one line, read under it before anyone allows it. */
  detail?: string;
}

const own = (label: string): CapabilityCopy => ({ label, risk: 'low', installerNeeds: 'AppInstall' });
const storage = (label: string): CapabilityCopy => ({ label, risk: 'low', installerNeeds: 'AppInstallAllowStorage' });

export const CAPABILITY_COPY: Record<Capability, CapabilityCopy> = {
  canvas: own('Draw in its own area of the page'),
  ui: own('Show its own buttons, menus and dialogs'),
  events: own('Respond to clicks and typing in its own area'),
  navigate: own('Open other pages in this workspace'),
  log: own('Write to its own diagnostic log'),
  random: own('Make random numbers, for keys of its own'),
  clock: own('Know the current time'),
  'ui.text': { label: 'Show you a text, and read what you write in it', risk: 'medium', installerNeeds: 'AppInstall' },
  'files.opened': { label: 'Save the files you open in it, and no others', risk: 'medium', installerNeeds: 'AppInstallAllowFiles' },
  'ui.conversation': { label: 'Show a conversation of its own, and read what you write in it', risk: 'medium', installerNeeds: 'AppInstall' },
  'nodes.read': { label: 'Read pages and what they contain', risk: 'medium', installerNeeds: 'AppInstallAllowNodeRead' },
  'nodes.write': { label: 'Add, rename and move pages', risk: 'high', installerNeeds: 'AppInstallAllowNodeWrite' },
  'md.edit': { label: 'Edit documents', risk: 'high', installerNeeds: 'AppInstallAllowMdEdit' },
  'files.read': { label: 'Read files stored in this workspace', risk: 'high', installerNeeds: 'AppInstallAllowFiles' },
  'files.write': { label: 'Save files to this workspace', risk: 'high', installerNeeds: 'AppInstallAllowFiles' },
  'chat.read': { label: 'Read messages in the page’s chat', risk: 'medium', installerNeeds: 'AppInstallAllowChat' },
  'chat.send': { label: 'Send messages in the page’s chat', risk: 'medium', installerNeeds: 'AppInstallAllowChat' },
  'window.people': { label: 'See who else is in this window', risk: 'medium', installerNeeds: 'AppInstallAllowMembers' },
  'members.list': { label: 'See who is a member', risk: 'medium', installerNeeds: 'AppInstallAllowMembers' },
  'storage.user': storage('Keep its own data for each person'),
  'storage.scope': storage('Keep data shared by everyone it is installed for'),
  'storage.node': storage('Keep its own data on each page'),
  'storage.blob': storage('Keep files of its own'),
  'storage.files': { label: 'Keep its own folder in this workspace’s files', risk: 'medium', installerNeeds: 'AppInstallAllowFiles' },
  'storage.local': storage('Keep data on this device'),
  'storage.node.authored': storage('Let each person post on a page under their own name'),
  'clipboard.read': { label: 'Read your clipboard when you allow it', risk: 'medium', installerNeeds: 'AppInstallAllowClipboard' },
  'clipboard.write': { label: 'Copy to your clipboard', risk: 'medium', installerNeeds: 'AppInstallAllowClipboard' },
  notifications: { label: 'Show notifications', risk: 'low', installerNeeds: 'AppInstallAllowNotifications' },
  documents: { label: 'Edit documents together in real time', risk: 'high', installerNeeds: 'AppInstall' },
  'net.host': { label: 'Reach these websites from each person’s computer', risk: 'high', installerNeeds: 'AppInstallAllowHostNetwork' },
  'net.host.private': { label: 'Reach the local network of each person’s computer', risk: 'critical', installerNeeds: 'AppInstallAllowPrivateNetwork' },
  'net.host.public': { label: 'Open any public web site you ask it to', risk: 'high', installerNeeds: 'AppInstallAllowPublicWeb',
    detail: 'This app can open any public web site you ask it to. Pages travel through your own Citadel agent, from your own address. It cannot reach your own computer, your home or work network, or this workspace.' },
  'net.server': { label: 'Reach these websites from the workspace server', risk: 'high', installerNeeds: 'AppInstallAllowServerNetwork' },
  'ihttp.serve': { label: 'Offer a service other members’ apps can call', risk: 'medium', installerNeeds: 'AppInstallAllowInternalServe' },
  'ihttp.call': { label: 'Call services other members’ apps offer', risk: 'medium', installerNeeds: 'AppInstallAllowInternalCall' },
  'ihttp.p2p.serve': { label: 'Let other members’ copies of this app run requests on each person’s device', risk: 'high', installerNeeds: 'AppInstallAllowPeerServe' },
  'ihttp.p2p.call': { label: 'Send requests straight to other members’ devices', risk: 'medium', installerNeeds: 'AppInstallAllowPeerCall' },
  'group.topic.subscribe': { label: 'Listen on this app’s own topics', risk: 'medium', installerNeeds: 'AppInstallAllowGroupTopics' },
  'group.topic.publish': { label: 'Post on this app’s own topics', risk: 'medium', installerNeeds: 'AppInstallAllowGroupTopics' },
  // Mirrors rules.rs: the member's agent reaches the named server for the app, as for net.host.
  'citadel.session': { label: 'Keep a connection to a Citadel server through your Citadel agent', risk: 'high', installerNeeds: 'AppInstallAllowHostNetwork' },
};

/** `citadel.session`'s consent label with the manifest's own servers named. */
export const sessionLabel = (servers: readonly string[]): string => `Keep a connection to ${servers.join(' and ')} through your Citadel agent`;

/** What the workspace server sees of P2P traffic, said wherever a member is asked to allow it. */
export const PEER_METADATA_DISCLOSURE: string =
  'The workspace server cannot read this traffic, but it does see who connects to whom, when, and how much is sent.';

/**
 * The capabilities each member allows for themselves, even when the installer granted them
 * (consent-model.ts), with the words of that per-member prompt. Keyed by the generated union.
 */
export const MEMBER_CONSENT_COPY: Partial<Record<Capability, string>> = {
  'ihttp.p2p.serve': 'Let other members’ copies of this app run requests on this device. They talk directly to your device; the workspace server cannot see or filter this traffic. Only members who also installed and allowed it can reach you. You can turn this off at any time in Apps → Installed.',
  'ihttp.p2p.call': 'Let this app send requests directly to other members’ devices. The workspace server cannot see or filter this traffic, but it does see who connects to whom and when.',
  'group.topic.subscribe': 'Join this app’s topics. Messages there are visible to everyone in the topic (members who installed and allowed this app); the server relays them but cannot read them.',
  'group.topic.publish': 'Post in this app’s topics. Everyone in the topic (members who installed and allowed this app) sees what it posts; the server relays it but cannot read it.',
};

/** Optional ones the install screen starts without: allowing one is a choice of its own, never the default. */
export const OFF_UNTIL_ALLOWED: readonly Capability[] = ['net.host.public'];

/** Granted only to an app signed by the first-party key (`first_party_only` in rules.rs). */
export const FIRST_PARTY_ONLY: ReadonlySet<Capability> = new Set<Capability>(['documents']);

/** What reaches a network: that category of the grant table. */
export const NETWORK_CAPABILITIES: ReadonlySet<Capability> = new Set(
  CAPABILITIES.filter((cap) => CAPABILITY_GRANT[cap].category === 'network'),
);

export const RISK_LABEL: Record<Risk, string> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk', critical: 'Critical risk' };
