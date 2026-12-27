import { useSyncExternalStore } from 'react';
import { Check, Loader2, ShieldAlert, X } from 'lucide-react';
import { blockedPillDismissed, permissionDialogRequested, promptPillDismissed } from '@/lib/connection-states/pill-requests';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { useServiceHealth } from '@/hooks/use-service-health';
import { useUnreadBrowserStore } from '@/hooks/use-unread-browser-store';
import { useAgentLossNotice } from '@/hooks/use-agent-restarting';
import { useAgentRequired } from '@/lib/onboarding/agent-optional';
import { askWhyTheAgentIsUnreachable } from '@/lib/agent-attention';
import type { LoopbackGrantAction } from '@/lib/loopback-permission';
import { useLoopbackState, type LoopbackState } from './use-loopback-state';
import { AGENT_PILL_COPY, agentPill, downTitle, type AgentPill } from '@/lib/connection-states/agent-pill';
import type { AgentLossNotice } from '@/lib/reconnect/agent-restart';
import { firstScreenVoice } from '@/lib/first-screen/card-voice';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { allowAccessInCard, askView, loopbackAsk, type AskView } from '@/lib/loopback-ask/loopback-ask';
import { AllowAccessPill } from './AllowAccessPill';
import { PillPlace } from './PillPlace';
import { pressAllowAccess } from './press-allow-access';

const reloadPage = (): void => window.location.reload();


/** The ids the specs and gates address; the older strip's for "down" and the grace, which they kept. */
const PILL_TEST_ID: Record<Exclude<AgentPill, null>, { testId: string }> = {
  down: { testId: 'agent-down-banner' },
  reconnecting: { testId: 'agent-restarting-banner' },
  updating: { testId: 'agent-restarting-banner' },
  connected: { testId: 'agent-connected-pill' },
  prompt: { testId: 'agent-prompt-pill' },
  'prompt-working': { testId: 'agent-prompt-pill' },
  blocked: { testId: 'agent-blocked-pill' },
};

const askForThePermissionState = (): void => permissionDialogRequested.set(true);
const putThePromptAway = (): void => promptPillDismissed.set(true);
const putTheBlockedPillAway = (): void => blockedPillDismissed.set(true);

/** The pills a person may put away until the next page load, and what their × does. */
const PUT_AWAY: { readonly [K in Exclude<AgentPill, null>]: (() => void) | null } = {
  reconnecting: null,
  updating: null,
  connected: null,
  down: null,
  prompt: null,
  'prompt-working': putThePromptAway,
  blocked: putTheBlockedPillAway,
};

/** The literal ids the specs and gates address, per ×. */
const DISMISS_TEST_ID: { readonly [K in 'prompt-working' | 'blocked']: { testId: string } } = {
  'prompt-working': { testId: 'agent-prompt-dismiss' },
  blocked: { testId: 'agent-blocked-dismiss' },
};

/** What pressing the pill does; null where it only says what is happening. */
const PRESS: { readonly [K in Exclude<AgentPill, null>]: (() => void) | null } = {
  reconnecting: null,
  updating: null,
  connected: null,
  down: askWhyTheAgentIsUnreachable,
  prompt: pressAllowAccess,
  'prompt-working': pressAllowAccess,
  blocked: askForThePermissionState,
};

/**
 * The small, non-blocking word under the header about the agent (owner-approved 2026-12-13):
 * "Reconnecting…" / "Updating Citadel Agent…" in a loss's grace, "Connected" for 2 s when it is
 * back, and "Can’t reach Citadel Agent" once it is down and the dialog is not on screen -- pressed,
 * it brings the dialog back. Replaces the full-width strip OfflineBanner drew for the agent.
 *
 * Where Chrome has still to ask about local-network access on a page that would use the installed
 * agent, it says "Allow access to Citadel Agent", and pressing it asks (the page never raises the
 * prompt unasked); while the in-page agent works, its × puts it away for the page. Refused, it
 * says "Citadel Agent blocked by Chrome", and pressing it opens the dialog's permission-denied
 * state; its × too puts it away for the page. It is the one owner of what a grant then calls for: a reload, or a dial.
 *
 * role="status", polite, and never focused: what is being typed is not lost to it. `navigatorRef`:
 * the browser's navigator (the app passes `navigator`); `pageHost`, the page's (`location.host`).
 */
export function AgentConnectionPill({ navigatorRef, pageHost }: { navigatorRef: Navigator; pageHost: string }): JSX.Element | null {
  const notice: AgentLossNotice = useAgentLossNotice();
  const { isOnline } = useOnlineStatus();
  const { isHealthy } = useServiceHealth();
  // Not on a page that works without the agent (creating a workspace), nor while the page waits on
  // this browser's own store: that agent answered, and its notice offers the way on.
  const agentRequired: boolean = useAgentRequired();
  const agentAnswered: boolean = useUnreadBrowserStore();
  const onGranted = (action: LoopbackGrantAction): void => { if (action === 'reload') reloadPage(); else pressAllowAccess(); };
  const { access, askable }: LoopbackState = useLoopbackState(navigatorRef, pageHost, onGranted);
  const promptDismissed: boolean = useSyncExternalStore(promptPillDismissed.subscribe, promptPillDismissed.get);
  const blockedDismissed: boolean = useSyncExternalStore(blockedPillDismissed.subscribe, blockedPillDismissed.get);
  // The first screen's card says it there, while it waits for the agent and after (lib/first-screen/card-voice.ts).
  const cardSpeaks: boolean = useSyncExternalStore(firstScreenVoice.subscribe, firstScreenVoice.get) !== 'none';
  const recovery: RecoveryState = useSyncExternalStore(installedAgentRecovery.subscribe, installedAgentRecovery.get);
  const waitingOnPerson: boolean = recovery === 'needed';
  const pill: AgentPill = agentPill({ notice, healthy: isHealthy, loopback: access, askable, promptDismissed, blockedDismissed, waitingOnPerson });
  // Pressed, "Allow access" stays to say it waits on Chrome, then that access is allowed, until it folds.
  const asked: AskView = askView(useSyncExternalStore(loopbackAsk.subscribe, loopbackAsk.get), askable);
  const allow: boolean = pill === 'prompt' || pill === 'prompt-working' || asked === 'waiting' || asked === 'granted';
  const cardAsks: boolean = useSyncExternalStore(allowAccessInCard.subscribe, allowAccessInCard.get);
  if ((pill === null && !allow) || !isOnline || !agentRequired || agentAnswered || cardSpeaks) return null;
  if (allow) {
    if (cardAsks) return null;
    return <AllowAccessPill view={asked === 'waiting' || asked === 'granted' ? asked : 'idle'} putAway={pill === 'prompt-working' ? putThePromptAway : null} />;
  }
  if (pill === null) return null;

  const busy: boolean = pill === 'reconnecting' || pill === 'updating';
  const press: (() => void) | null = PRESS[pill];
  const putAway: (() => void) | null = PUT_AWAY[pill];
  const words: string = pill === 'down' ? downTitle(recovery) : AGENT_PILL_COPY[pill];
  return (
    <PillPlace>
      <div
        role="status"
        aria-live="polite"
        data-testid={PILL_TEST_ID[pill].testId}
        data-pill={pill}
        className={[
          'flex h-[34px] max-w-[calc(100vw-32px)] items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card pl-3',
          putAway ? 'pr-1' : 'pr-4',
          'text-[13px] font-medium text-foreground shadow-lg max-sm:h-[36px] max-sm:text-[14px] coarse:h-[48px]',
        ].join(' ')}
      >
        {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary-accent" aria-hidden="true" />}
        {pill === 'connected' && <Check className="h-4 w-4 shrink-0 text-success-emphasis" aria-hidden="true" />}
        {pill === 'blocked' && <ShieldAlert className="h-4 w-4 shrink-0 text-warning-emphasis" aria-hidden="true" />}
        {press ? (
          <button type="button" className="min-h-[24px] underline-offset-4 hover:underline coarse:min-h-[44px]" onClick={press}>
            {words}
          </button>
        ) : (
          <span>{words}</span>
        )}
        {putAway && (pill === 'prompt-working' || pill === 'blocked') && (
          <button type="button" data-testid={DISMISS_TEST_ID[pill].testId} aria-label={AGENT_PILL_COPY.dismissLabel} onClick={putAway}
            className="inline-flex h-[28px] w-[28px] shrink-0 coarse:h-[44px] coarse:w-[44px] items-center justify-center rounded-full text-muted-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </PillPlace>
  );
}
