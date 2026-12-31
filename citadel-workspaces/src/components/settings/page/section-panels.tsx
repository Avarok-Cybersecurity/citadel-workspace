/**
 * What each section of Settings shows: the components that were the pop-up's tabs and the
 * workspace's dialogs, arranged under the section they belong to. Nothing here holds a setting;
 * each row reads and writes where it always did.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { SettingsSection } from '@/lib/settings/sections';
import { AdvancedSettingsTab } from '../AdvancedSettingsTab';
import { AgentUpdateRow } from '../AgentUpdateRow';
import { AppearanceSettingsTab } from '../AppearanceSettingsTab';
import { CallSoundsRow } from '../CallSoundsRow';
import { ConnectionsSettingsTab } from '../ConnectionsSettingsTab';
import { NotificationsSettingsTab } from '../NotificationsSettingsTab';
import { PermissionsSettingsTab } from '../PermissionsSettingsTab';
import { PrivacySettingsTab } from '../PrivacySettingsTab';
import { ProfileSettings } from '../ProfileSettings';
import { SecuritySettingsTab } from '../SecuritySettingsTab';
import { VolunteerPage } from '../volunteer/VolunteerPage';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { VOLUNTEER_PAGE_COPY } from '@/lib/volunteer/copy';
import { VPN_COPY } from '@/lib/vpn/copy';

export interface PanelProps {
  /** False on the first screen: rows that ask the workspace's server are left out. */
  signedIn: boolean;
}

/** Profile: who you are here, then what your role lets you do. */
function ProfilePanel(): JSX.Element {
  return <><ProfileSettings /><PermissionsSettingsTab /></>;
}
function NotificationsPanel(): JSX.Element {
  return <><CallSoundsRow /><NotificationsSettingsTab /></>;
}
/** Privacy, with who may connect to you beside who may see you. */
function PrivacyPanel({ signedIn }: PanelProps): JSX.Element {
  return <><PrivacySettingsTab />{signedIn && <ConnectionsSettingsTab />}</>;
}
function AdvancedPanel(): JSX.Element {
  return <><AdvancedSettingsTab /><AgentUpdateRow /></>;
}

// These sections load when opened: most people never see them.
type Later = LazyExoticComponent<ComponentType>;
const About: Later = lazy(() => import('@/components/about/About').then((m) => ({ default: m.About })));
const General: Later = lazy(() => import('@/components/admin/workspace-settings/WorkspaceGeneralSettings').then((m) => ({ default: m.WorkspaceGeneralSettings })));
const Members: Later = lazy(() => import('@/components/members/MembersAndRoles').then((m) => ({ default: m.MembersAndRoles })));
const Network: Later = lazy(() => import('@/components/admin/workspace-settings/network/NetworkSection').then((m) => ({ default: m.NetworkSection })));
const Apps: Later = lazy(() => import('./AppsSection').then((m) => ({ default: m.AppsSection })));
const Billing: Later = lazy(() => import('./BillingSection').then((m) => ({ default: m.BillingSection })));
// Its own chunk, and none at all in a build with the VPN flag off (09 §9.3).
const Vpn: Later | null = __VPN__ ? lazy(() => import('../vpn/VpnSection')) : null;

/** The open section's controls. */
export function SectionPanel({ section, signedIn }: PanelProps & { section: SettingsSection }): JSX.Element {
  switch (section) {
    case 'profile': return <ProfilePanel />;
    case 'appearance': return <AppearanceSettingsTab />;
    case 'notifications': return <NotificationsPanel />;
    case 'privacy': return <PrivacyPanel signedIn={signedIn} />;
    case 'vpn': return Vpn === null ? <></> : <Vpn />;
    case 'volunteer': return <VolunteerPage resolveCid={getCurrentCid} />;
    case 'security': return <SecuritySettingsTab />;
    case 'advanced': return <AdvancedPanel />;
    case 'about': return <About />;
    case 'general': return <General />;
    case 'members': return <Members />;
    case 'network': return <Network />;
    case 'apps': return <Apps />;
    case 'billing': return <Billing />;
  }
}

/** One sentence under each section's name. */
export function sectionSummary(section: SettingsSection, workspaceName: string): string {
  switch (section) {
    case 'profile': return 'Your picture, email and job title are visible to members of this workspace. Clear a field to remove it.';
    case 'appearance': return 'How Citadel looks on this device. What you read and write is never see-through.';
    case 'notifications': return 'What may tell you something, and how.';
    case 'privacy': return 'What other people can see about you, and who may connect with you.';
    case 'vpn': return __VPN__ ? VPN_COPY.summary : '';
    case 'volunteer': return VOLUNTEER_PAGE_COPY.summary;
    case 'security': return 'How you sign in, the devices you sign in on, and what this device keeps.';
    case 'advanced': return 'For this device: updates to the local agent, and internals.';
    case 'about': return 'The version you are using, and the computer it runs on.';
    case 'general': return `The name, icon and rules of ${workspaceName}. Every member sees the name and icon.`;
    case 'members': return `Everyone in ${workspaceName}. A role sets what someone can do everywhere; a space can add to it.`;
    case 'network': return "Relays carry encrypted traffic when two members can't connect directly. They forward ciphertext and can't read it.";
    case 'apps': return `Apps add tabs and tools to ${workspaceName}.`;
    case 'billing': return `The plan ${workspaceName} is on.`;
  }
}
