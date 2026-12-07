/**
 * A first-time phone user's way from an invite link to a conversation, as one function of
 * what is known (`onboardingStep`) and one of what the person did (`applyOnboardingEvent`).
 *
 * The order, and why:
 *
 *   1. In another app's web view nothing can be installed, so leave it first.
 *   2. Install. On iOS notifications and lasting storage exist only for an installed app, so a
 *      phone is asked to install before anything is kept. The person may decline and carry on
 *      in the browser; that is recorded, not assumed.
 *   3. The installed app's first launch takes the invite over from the browser when the two do
 *      not share storage (invite-handoff.ts). It may be skipped: not everyone has an invite.
 *   4. The agent. A phone runs it in the page; a build without it is an explicit stop.
 *   5. Sign in or register, then storage, then notifications: each needs the one before.
 *
 * Pure: the component gathers the facts, renders the step, and dispatches the events.
 */
import type { DeviceProfile, InAppBrowser, MobileOs } from './device-profile';
import type { PendingInvite } from './invite-handoff';
import type { PersistentStorageOutcome, PushSubscriptionOutcome } from './lane-seams';
import { chooseAgentTransport, type InPageAgentAvailability, type TransportChoice } from './transport-choice';

/** A lane step's state: not yet asked, answered, or declined for now. */
export type LaneStepState<Outcome extends string> = 'not-asked' | Outcome | 'skipped';

/**
 * Whether this build registered a lane's implementation (lane-seams.ts). Not recorded: a step
 * passed over because its lane had not shipped is asked once it has.
 */
export type LaneAvailability = 'provided' | 'not-provided';

/** What the person has decided, kept across launches (onboarding-store.ts). */
export interface OnboardingRecord {
  readonly installDeferred: boolean;
  readonly invite: PendingInvite | null;
  readonly handoff: 'pending' | 'done';
  readonly persistence: LaneStepState<PersistentStorageOutcome>;
  readonly notifications: LaneStepState<PushSubscriptionOutcome>;
}

export const FRESH_RECORD: OnboardingRecord = {
  installDeferred: false,
  invite: null,
  handoff: 'pending',
  persistence: 'not-asked',
  notifications: 'not-asked',
};

/** What the page knows now, on top of the record. */
export interface OnboardingFacts {
  readonly profile: DeviceProfile;
  readonly inPageAgent: InPageAgentAvailability;
  /**
   * Chromium's install prompt: offered and replayable, not offered, or accepted from this tab.
   * Accepted means the app is now on the home screen while the person is still in the browser.
   */
  readonly installPrompt: 'available' | 'not-offered' | 'accepted';
  readonly signedIn: boolean;
  readonly lanes: { readonly persistence: LaneAvailability; readonly push: LaneAvailability };
  readonly record: OnboardingRecord;
}

export type InstallMethod = 'ios-share-sheet' | 'browser-prompt' | 'browser-menu';

export type OnboardingStep =
  | { readonly step: 'not-needed' }
  | { readonly step: 'unsupported-platform' }
  | { readonly step: 'open-in-browser'; readonly os: MobileOs; readonly app: InAppBrowser }
  | { readonly step: 'install'; readonly os: MobileOs; readonly method: InstallMethod; readonly invite: PendingInvite | null }
  /** Installed from this tab: open the app, which shares this tab's storage and so its invite. */
  | { readonly step: 'open-installed-app'; readonly invite: PendingInvite | null }
  | { readonly step: 'invite-handoff' }
  | { readonly step: 'agent-unavailable' }
  | { readonly step: 'account'; readonly invite: PendingInvite | null }
  | { readonly step: 'persist-storage' }
  | { readonly step: 'notifications' }
  | { readonly step: 'done' };

export function onboardingStep(f: OnboardingFacts): OnboardingStep {
  const p: DeviceProfile = f.profile;
  if (p.kind === 'desktop') return { step: 'not-needed' };
  if (p.kind === 'unknown') return { step: 'unsupported-platform' };
  const r: OnboardingRecord = f.record;
  if (p.inApp !== null) return { step: 'open-in-browser', os: p.os, app: p.inApp };
  if (!p.installed && !r.installDeferred) {
    if (f.installPrompt === 'accepted') return { step: 'open-installed-app', invite: r.invite };
    const method: InstallMethod = p.os === 'ios' ? 'ios-share-sheet' : f.installPrompt === 'available' ? 'browser-prompt' : 'browser-menu';
    return { step: 'install', os: p.os, method, invite: r.invite };
  }
  if (p.installed && r.invite === null && r.handoff === 'pending') return { step: 'invite-handoff' };
  const transport: TransportChoice = chooseAgentTransport(p, f.inPageAgent, 'not-probed');
  if (transport.kind !== 'worker') return { step: 'agent-unavailable' };
  if (!f.signedIn) return { step: 'account', invite: r.invite };
  if (r.persistence === 'not-asked' && f.lanes.persistence === 'provided') return { step: 'persist-storage' };
  if (r.notifications === 'not-asked' && f.lanes.push === 'provided') return { step: 'notifications' };
  return { step: 'done' };
}

export type OnboardingEvent =
  | { readonly type: 'invite-seen'; readonly invite: PendingInvite }
  | { readonly type: 'install-deferred' }
  | { readonly type: 'invite-handed-off'; readonly invite: PendingInvite }
  | { readonly type: 'handoff-skipped' }
  /** The account step opened the join wizard with the invite: it is used, and not offered again. */
  | { readonly type: 'invite-opened' }
  | { readonly type: 'persistence-answered'; readonly outcome: LaneStepState<PersistentStorageOutcome> }
  | { readonly type: 'notifications-answered'; readonly outcome: LaneStepState<PushSubscriptionOutcome> };

export function applyOnboardingEvent(r: OnboardingRecord, e: OnboardingEvent): OnboardingRecord {
  switch (e.type) {
    case 'invite-seen':
      return { ...r, invite: e.invite };
    case 'install-deferred':
      return { ...r, installDeferred: true };
    case 'invite-handed-off':
      return { ...r, invite: e.invite, handoff: 'done' };
    case 'handoff-skipped':
      return { ...r, handoff: 'done' };
    case 'invite-opened':
      return { ...r, invite: null, handoff: 'done' };
    case 'persistence-answered':
      return { ...r, persistence: e.outcome };
    case 'notifications-answered':
      return { ...r, notifications: e.outcome };
  }
}
