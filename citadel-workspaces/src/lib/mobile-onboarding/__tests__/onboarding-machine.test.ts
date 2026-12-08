import { describe, it, expect } from 'vitest';
import {
  applyOnboardingEvent,
  FRESH_RECORD,
  onboardingStep,
  type OnboardingEvent,
  type OnboardingFacts,
  type OnboardingRecord,
  type OnboardingStep,
} from '../onboarding-machine';
import type { DeviceProfile } from '../device-profile';

const INVITE = { server: 'acme.example.test' } as const;
const iosSafari: DeviceProfile = { kind: 'mobile', os: 'ios', browser: 'safari', installed: false, inApp: null };
const iosInstalled: DeviceProfile = { ...iosSafari, installed: true };
const pixel: DeviceProfile = { kind: 'mobile', os: 'android', browser: 'chromium', installed: false, inApp: null };

function facts(profile: DeviceProfile, over: Partial<OnboardingFacts> = {}): OnboardingFacts {
  return {
    profile,
    inPageAgent: 'provisioned',
    installPrompt: 'not-offered',
    signedIn: false,
    lanes: { persistence: 'provided', push: 'provided' },
    record: FRESH_RECORD,
    ...over,
  };
}

const run = (record: OnboardingRecord, ...events: OnboardingEvent[]): OnboardingRecord => events.reduce(applyOnboardingEvent, record);

describe('who the flow is for', () => {
  it('leaves a computer to the existing landing page', () => {
    expect(onboardingStep(facts({ kind: 'desktop' }))).toEqual<OnboardingStep>({ step: 'not-needed' });
  });

  it('stops on a platform it cannot place', () => {
    expect(onboardingStep(facts({ kind: 'unknown', userAgent: '' }))).toEqual({ step: 'unsupported-platform' });
  });
});

describe('in another app', () => {
  it('asks to open the link in the browser before anything else, even with an invite', () => {
    const inInstagram: DeviceProfile = { ...iosSafari, browser: 'other', inApp: 'instagram' };
    expect(onboardingStep(facts(inInstagram, { record: { ...FRESH_RECORD, invite: INVITE } })))
      .toEqual({ step: 'open-in-browser', os: 'ios', app: 'instagram' });
  });
});

describe('in the phone browser, not installed', () => {
  it('shows iOS the share-sheet steps, carrying the invite to show', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-seen', invite: INVITE });
    expect(onboardingStep(facts(iosSafari, { record }))).toEqual({ step: 'install', os: 'ios', method: 'ios-share-sheet', invite: INVITE });
  });

  it('offers Android the browser prompt when Chromium has offered one, and the menu when not', () => {
    expect(onboardingStep(facts(pixel, { installPrompt: 'available' }))).toMatchObject({ step: 'install', method: 'browser-prompt' });
    expect(onboardingStep(facts(pixel))).toMatchObject({ step: 'install', method: 'browser-menu' });
  });

  it('tells Android, once installed from this tab, to open the app, which shares this storage and so the invite', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-seen', invite: INVITE });
    expect(onboardingStep(facts(pixel, { installPrompt: 'accepted', record }))).toEqual({ step: 'open-installed-app', invite: INVITE });
  });

  it('lets the person stay in the tab after installing', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-seen', invite: INVITE }, { type: 'install-deferred' });
    expect(onboardingStep(facts(pixel, { installPrompt: 'accepted', record }))).toEqual({ step: 'account', invite: INVITE });
  });

  it('lets the person carry on in the browser, straight to the account with the invite', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-seen', invite: INVITE }, { type: 'install-deferred' });
    expect(onboardingStep(facts(iosSafari, { record }))).toEqual({ step: 'account', invite: INVITE });
  });
});

describe('the installed app, first launch', () => {
  it('asks iOS for the invite the browser could not hand over', () => {
    expect(onboardingStep(facts(iosInstalled))).toEqual({ step: 'invite-handoff' });
  });

  it('goes to the account with the handed-off invite', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-handed-off', invite: INVITE });
    expect(onboardingStep(facts(iosInstalled, { record }))).toEqual({ step: 'account', invite: INVITE });
  });

  it('goes to the account without one when the person has none', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'handoff-skipped' });
    expect(onboardingStep(facts(iosInstalled, { record }))).toEqual({ step: 'account', invite: null });
  });

  it('skips the hand-off when storage is shared and the invite is already known (Android)', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-seen', invite: INVITE });
    expect(onboardingStep(facts({ ...pixel, installed: true }, { record }))).toEqual({ step: 'account', invite: INVITE });
  });

  it('offers the invite once: after the join wizard opens with it, a later visit is a plain account step', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'invite-handed-off', invite: INVITE }, { type: 'invite-opened' });
    expect(onboardingStep(facts(iosInstalled, { record }))).toEqual({ step: 'account', invite: null });
  });

  it('stops, named, when this build cannot run the agent in the page', () => {
    const record: OnboardingRecord = run(FRESH_RECORD, { type: 'handoff-skipped' });
    expect(onboardingStep(facts(iosInstalled, { record, inPageAgent: 'not-provisioned' }))).toEqual({ step: 'agent-unavailable' });
  });
});

describe('after signing in', () => {
  const ready: OnboardingRecord = run(FRESH_RECORD, { type: 'handoff-skipped' });

  it('asks for storage, then notifications, then is done', () => {
    expect(onboardingStep(facts(iosInstalled, { record: ready, signedIn: true }))).toEqual({ step: 'persist-storage' });
    const stored: OnboardingRecord = run(ready, { type: 'persistence-answered', outcome: 'persisted' });
    expect(onboardingStep(facts(iosInstalled, { record: stored, signedIn: true }))).toEqual({ step: 'notifications' });
    const notified: OnboardingRecord = run(stored, { type: 'notifications-answered', outcome: 'denied' });
    expect(onboardingStep(facts(iosInstalled, { record: notified, signedIn: true }))).toEqual({ step: 'done' });
  });

  it('treats "not now" as answered, so it does not ask again on every launch', () => {
    const record: OnboardingRecord = run(ready, { type: 'persistence-answered', outcome: 'skipped' }, { type: 'notifications-answered', outcome: 'skipped' });
    expect(onboardingStep(facts(iosInstalled, { record, signedIn: true }))).toEqual({ step: 'done' });
  });

  it('passes over a lane that has not shipped, and asks once it has', () => {
    const none: OnboardingFacts = facts(iosInstalled, { record: ready, signedIn: true, lanes: { persistence: 'not-provided', push: 'not-provided' } });
    expect(onboardingStep(none)).toEqual({ step: 'done' });
    expect(onboardingStep({ ...none, lanes: { persistence: 'not-provided', push: 'provided' } })).toEqual({ step: 'notifications' });
  });
});
