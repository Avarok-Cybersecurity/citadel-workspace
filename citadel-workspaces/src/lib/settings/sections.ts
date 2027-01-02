/**
 * Settings' sections: one list, in two groups. "You" is the person's own; the workspace's are shown
 * only to someone who may change them. The nav, the routes and every request to open Settings at a
 * section read this list, so a section has one name and one address.
 *
 * Pure: who is asking is the caller's to say (use-admin-standing for a signed-in person).
 */
export type SettingsSection =
  | 'profile' | 'appearance' | 'notifications' | 'privacy' | 'vpn' | 'volunteer' | 'security' | 'advanced' | 'about'
  | 'general' | 'members' | 'network' | 'apps' | 'billing';

export type SettingsGroup = 'you' | 'workspace';

export interface SectionInfo {
  readonly id: SettingsSection;
  readonly group: SettingsGroup;
  /** The whole name, at every width. */
  readonly label: string;
}

/**
 * Every section a build holds. VPN is there only in a build with the VPN flag
 * (docs/plans/vpn/09-build-flag.md §9.3): off, it has no route either, since a route is a section
 * this list holds.
 */
export function sectionsBuilt(vpn: boolean): readonly SectionInfo[] {
  return [
    { id: 'profile', group: 'you', label: 'Profile' },
    { id: 'appearance', group: 'you', label: 'Appearance' },
    { id: 'notifications', group: 'you', label: 'Notifications' },
    { id: 'privacy', group: 'you', label: 'Privacy' },
    ...(vpn ? [{ id: 'vpn', group: 'you', label: 'VPN' } as const] : []),
    { id: 'volunteer', group: 'you', label: 'Volunteer' },
    { id: 'security', group: 'you', label: 'Sign-in and devices' },
    { id: 'advanced', group: 'you', label: 'Advanced' },
    { id: 'about', group: 'you', label: 'About' },
    { id: 'general', group: 'workspace', label: 'General' },
    { id: 'members', group: 'workspace', label: 'Members and roles' },
    { id: 'network', group: 'workspace', label: 'Network' },
    { id: 'apps', group: 'workspace', label: 'Apps' },
    { id: 'billing', group: 'workspace', label: 'Plan and billing' },
  ];
}

export const SECTIONS: readonly SectionInfo[] = sectionsBuilt(__VPN__);

export interface SettingsStanding {
  /** A session in this tab; false on the first screen, where only the device's settings apply. */
  readonly signedIn: boolean;
  /** Manages roles or configures the workspace (use-admin-standing). */
  readonly isAdmin: boolean;
  /** Holds UpdateWorkspace: the workspace's name, icon and policies are theirs to change. */
  readonly canEditWorkspace: boolean;
  /** Holds ManageNetwork: the workspace's TURN servers are theirs to change. */
  readonly managesNetwork: boolean;
  /** A hosted workspace with a plan to manage. */
  readonly offersBilling: boolean;
  /** The agent's greeting carries VPN support: one built without VPN gets no VPN section. */
  readonly agentHasVpn: boolean;
  /** Whether the administrator question has an answer: false while it is on its way, or could not be asked. */
  readonly adminAnswered: boolean;
}

function shows(section: SettingsSection, standing: SettingsStanding): boolean {
  switch (section) {
    // A profile is an account's; the rest of "You" is kept on the device.
    case 'profile': return standing.signedIn;
    // Volunteering is an account's choice, kept by the agent for its session.
    case 'volunteer': return standing.signedIn;
    // A tunnel is an account's, run by an agent that can: the greeting says so, at run time.
    case 'vpn': return standing.signedIn && standing.agentHasVpn;
    case 'general': return standing.signedIn && standing.isAdmin && standing.canEditWorkspace;
    case 'members': return standing.signedIn && standing.isAdmin;
    case 'network': return standing.signedIn && standing.managesNetwork;
    // Anyone may install an app for themselves; the marketplace gates each action on its own permission.
    case 'apps': return standing.signedIn;
    case 'billing': return standing.signedIn && standing.isAdmin && standing.offersBilling;
    default: return true;
  }
}

/** Of `sections`, the ones this person sees, in order. */
export function shownFrom(sections: readonly SectionInfo[], standing: SettingsStanding): SectionInfo[] {
  return sections.filter((section: SectionInfo): boolean => shows(section.id, standing));
}

/** The sections this person sees in this build, in order. */
export function shownSections(standing: SettingsStanding): SectionInfo[] {
  return shownFrom(SECTIONS, standing);
}

/**
 * Why a section this person asked for is not shown. An administrator of a workspace with no plan
 * (self-hosted, or a host with billing off) is told so, not asked to wait for permissions they hold.
 */
export function whySectionIsHidden(section: SettingsSection, standing: SettingsStanding, workspaceName: string): string {
  const label: string = SECTIONS.find((s: SectionInfo): boolean => s.id === section)?.label ?? section;
  if (!standing.signedIn) return `Sign in to a workspace to change ${label.toLowerCase()}.`;
  if (section === 'billing' && standing.isAdmin && !standing.offersBilling) return `${workspaceName} has no plan or billing to manage here.`;
  if (standing.adminAnswered) return `${label} is for people who administer ${workspaceName}. Ask one of them if something here needs changing.`;
  return `${label} is for people who administer ${workspaceName}. If that is you, it appears once your permissions have loaded.`;
}

const SIGNED_IN_BASE: string = '/settings';
const DEVICE_BASE: string = '/device-settings';

/** A section's address; null is the list itself (what a phone shows first). */
export function settingsPath(section: SettingsSection | null, signedIn: boolean): string {
  const base: string = signedIn ? SIGNED_IN_BASE : DEVICE_BASE;
  return section === null ? base : `${base}/${section}`;
}

/** The section a route names; null when it names none, or one that does not exist. */
export function sectionFromParam(param: string | undefined): SettingsSection | null {
  return SECTIONS.find((section: SectionInfo): boolean => section.id === param)?.id ?? null;
}
