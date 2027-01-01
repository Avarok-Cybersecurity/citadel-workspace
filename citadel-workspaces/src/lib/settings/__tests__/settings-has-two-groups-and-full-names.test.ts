/**
 * Settings is one list in two groups: "You", and the workspace for whoever may change it. Every item
 * carries its whole name (the pop-up wrote "Notify" and "Perms"), a signed-out device sees only what
 * belongs to the device, and each workspace item shows only to someone with its permission.
 * Pure rules: no mocks.
 */
import { describe, it, expect } from 'vitest';
import { sectionFromParam, sectionsBuilt, settingsPath, shownFrom, shownSections, type SectionInfo, type SettingsStanding } from '../sections';

const MEMBER: SettingsStanding = { signedIn: true, isAdmin: false, canEditWorkspace: false, managesNetwork: false, offersBilling: false, adminAnswered: true, agentHasVpn: false };
const OWNER: SettingsStanding = { signedIn: true, isAdmin: true, canEditWorkspace: true, managesNetwork: true, offersBilling: true, adminAnswered: true, agentHasVpn: false };
const ids = (standing: SettingsStanding): string[] => shownSections(standing).map((s: SectionInfo): string => s.id);

describe('the settings sections', () => {
  it('are "You" then the workspace, in the approved order, each with its full name', () => {
    expect(sectionsBuilt(false).filter((s: SectionInfo): boolean => s.group === 'you').map((s: SectionInfo): string => s.label))
      .toEqual(['Profile', 'Appearance', 'Notifications', 'Privacy', 'Volunteer', 'Sign-in and devices', 'Advanced', 'About']);
    expect(sectionsBuilt(false).filter((s: SectionInfo): boolean => s.group === 'workspace').map((s: SectionInfo): string => s.label))
      .toEqual(['General', 'Members and roles', 'Network', 'Apps', 'Plan and billing']);
  });

  it('show an owner everything', () => {
    expect(ids(OWNER)).toEqual(['profile', 'appearance', 'notifications', 'privacy', 'volunteer', 'security', 'advanced', 'about', 'general', 'members', 'network', 'apps', 'billing']);
  });

  it('show a member their own settings and the apps, and no administration', () => {
    expect(ids(MEMBER)).toEqual(['profile', 'appearance', 'notifications', 'privacy', 'volunteer', 'security', 'advanced', 'about', 'apps']);
  });

  it('show someone who manages roles the members, and the workspace only if they may edit it', () => {
    expect(ids({ ...MEMBER, isAdmin: true })).toEqual(['profile', 'appearance', 'notifications', 'privacy', 'volunteer', 'security', 'advanced', 'about', 'members', 'apps']);
  });

  it('show Network only to someone who manages the network, whatever else they hold', () => {
    expect(ids({ ...OWNER, managesNetwork: false })).not.toContain('network');
    expect(ids({ ...MEMBER, isAdmin: true, managesNetwork: true })).toContain('network');
    expect(ids({ ...MEMBER, managesNetwork: true, signedIn: false })).not.toContain('network');
  });

  it('offer billing only where there is a plan', () => {
    expect(ids({ ...OWNER, offersBilling: false, agentHasVpn: false })).not.toContain('billing');
  });

  it('show a signed-out device only what is the device\'s', () => {
    expect(ids({ signedIn: false, isAdmin: false, canEditWorkspace: false, managesNetwork: false, offersBilling: false, adminAnswered: true, agentHasVpn: false }))
      .toEqual(['appearance', 'notifications', 'privacy', 'security', 'advanced', 'about']);
  });

  it('hold VPN after Privacy only in a build with the VPN flag, for a signed-in account whose agent has it', () => {
    const vpnIds = (standing: SettingsStanding): string[] => shownFrom(sectionsBuilt(true), standing).map((s: SectionInfo): string => s.id);
    expect(vpnIds({ ...MEMBER, agentHasVpn: true }).slice(0, 6)).toEqual(['profile', 'appearance', 'notifications', 'privacy', 'vpn', 'volunteer']);
    expect(vpnIds(MEMBER)).not.toContain('vpn');
    expect(vpnIds({ ...MEMBER, agentHasVpn: true, signedIn: false })).not.toContain('vpn');
    expect(shownFrom(sectionsBuilt(false), { ...OWNER, agentHasVpn: true }).map((s: SectionInfo): string => s.id)).not.toContain('vpn');
    expect(sectionsBuilt(true).find((s: SectionInfo): boolean => s.id === 'vpn')?.label).toBe('VPN');
  });

  it('have one address each, inside the workspace or on the device', () => {
    expect(settingsPath('privacy', true)).toBe('/settings/privacy');
    expect(settingsPath(null, true)).toBe('/settings');
    expect(settingsPath('appearance', false)).toBe('/device-settings/appearance');
    expect(sectionFromParam('security')).toBe('security');
    expect(sectionFromParam('perms')).toBeNull();
    expect(sectionFromParam(undefined)).toBeNull();
  });
});
