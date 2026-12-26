import { describe, expect, it } from 'vitest';
import { whySectionIsHidden, type SettingsStanding } from '@/lib/settings/sections';

// An owner of a workspace with no plan (self-hosted, or a host with billing off): every permission, no billing.
const OWNER_WITHOUT_A_PLAN: SettingsStanding = { signedIn: true, isAdmin: true, canEditWorkspace: true, managesNetwork: true, offersBilling: false, adminAnswered: true, agentHasVpn: false };
// A member whose answers have come back: not an administrator, and known not to be.
const MEMBER: SettingsStanding = { signedIn: true, isAdmin: false, canEditWorkspace: false, managesNetwork: false, offersBilling: true, adminAnswered: true, agentHasVpn: false };
// Someone whose permission answers are still on their way.
const NOT_YET_KNOWN: SettingsStanding = { ...MEMBER, adminAnswered: false };

describe('a section that is not shown says why, truthfully', () => {
  it('does not tell an administrator to wait for permissions they already have', () => {
    const why: string = whySectionIsHidden('billing', OWNER_WITHOUT_A_PLAN, 'Acme');
    expect(why).not.toMatch(/permissions have loaded/);
    expect(why).toMatch(/Acme has no plan/);
  });

  it('tells someone who is not an administrator who it is for, without promising it may appear', () => {
    const why: string = whySectionIsHidden('members', MEMBER, 'Acme');
    expect(why).toMatch(/for people who administer Acme/);
    expect(why).not.toMatch(/permissions have loaded/);
  });

  it('says it may appear only while the answer is still on its way', () => {
    expect(whySectionIsHidden('members', NOT_YET_KNOWN, 'Acme')).toMatch(/appears once your permissions have loaded/);
  });

  it('asks a signed-out visitor to sign in', () => {
    expect(whySectionIsHidden('members', { ...MEMBER, signedIn: false }, 'Acme')).toBe('Sign in to a workspace to change members and roles.');
  });
});
