import { Check, Loader2 } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { useServiceHealth } from '@/hooks/use-service-health';
import { useUnreadBrowserStore } from '@/hooks/use-unread-browser-store';
import { useAgentLossNotice } from '@/hooks/use-agent-restarting';
import { useAgentRequired } from '@/lib/onboarding/agent-optional';
import { askWhyTheAgentIsUnreachable } from '@/lib/agent-attention';
import type { LoopbackGrantAction } from '@/lib/loopback-permission';
import { useLoopbackState, type LoopbackState } from './use-loopback-state';
import { AGENT_PILL_COPY, agentPill, type AgentPill } from '@/lib/connection-states/agent-pill';
import type { AgentLossNotice } from '@/lib/reconnect/agent-restart';

const reloadPage = (): void => window.location.reload();

/** Loaded on the press: the dial reaches the page's socket (ask-the-installed-agent.ts). */
function askTheInstalledAgent(): void {
  void import('./ask-the-installed-agent').then((m: typeof import('./ask-the-installed-agent')) => m.askTheInstalledAgent())
    .catch((e: unknown): void => console.error('Dialling the installed agent failed', e));
}

/** The ids the specs and gates address; the older strip's for "down" and the grace, which they kept. */
const PILL_TEST_ID: Record<Exclude<AgentPill, null>, { testId: string }> = {
  down: { testId: 'agent-down-banner' },
  reconnecting: { testId: 'agent-restarting-banner' },
  updating: { testId: 'agent-restarting-banner' },
  connected: { testId: 'agent-connected-pill' },
  prompt: { testId: 'agent-prompt-pill' },
};

/**
 * The small, non-blocking word under the header about the agent (owner-approved 2026-12-13):
 * "Reconnecting…" / "Updating Citadel Agent…" in a loss's grace, "Connected" for 2 s when it is
 * back, and "Can’t reach Citadel Agent" once it is down and the dialog is not on screen -- pressed,
 * it brings the dialog back. Replaces the full-width strip OfflineBanner drew for the agent.
 *
 * Where Chrome has still to ask about local-network access on a page that would use the installed
 * agent, it says "Choose Allow when Chrome asks", and pressing it asks (the page never raises the
 * prompt unasked). It is the one owner of what a grant then calls for: a reload, or a dial.
 *
 * role="status", polite, and never focused: what is being typed is not lost to it. `navigatorRef`:
 * the browser's navigator (the app passes `navigator`).
 */
export function AgentConnectionPill({ navigatorRef }: { navigatorRef: Navigator }): JSX.Element | null {
  const notice: AgentLossNotice = useAgentLossNotice();
  const { isOnline } = useOnlineStatus();
  const { isHealthy } = useServiceHealth();
  // Not on a page that works without the agent (creating a workspace), nor while the page waits on
  // this browser's own store: that agent answered, and its notice offers the way on.
  const agentRequired: boolean = useAgentRequired();
  const agentAnswered: boolean = useUnreadBrowserStore();
  const onGranted = (action: LoopbackGrantAction): void => { if (action === 'reload') reloadPage(); else askTheInstalledAgent(); };
  const { access, askable }: LoopbackState = useLoopbackState(navigatorRef, onGranted);
  const pill: AgentPill = agentPill({ notice, healthy: isHealthy, loopback: access, askable });
  if (pill === null || !isOnline || !agentRequired || agentAnswered) return null;

  const busy: boolean = pill === 'reconnecting' || pill === 'updating';
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={PILL_TEST_ID[pill].testId}
      data-pill={pill}
      className={[
        'fixed left-1/2 z-banner -translate-x-1/2',
        'top-[calc(var(--app-top,0px)+var(--app-header-height,0px)+var(--offline-banner-height,0px)+var(--agent-strip-height,0px)+12px)]',
        'flex h-[34px] max-w-[calc(100vw-32px)] items-center gap-2 whitespace-nowrap rounded-full border border-border bg-card pl-3 pr-4',
        'text-[13px] font-medium text-foreground shadow-lg max-sm:h-[36px] max-sm:text-[14px]',
      ].join(' ')}
    >
      {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary-accent" aria-hidden="true" />}
      {pill === 'connected' && <Check className="h-4 w-4 shrink-0 text-success-emphasis" aria-hidden="true" />}
      {pill === 'down' || pill === 'prompt' ? (
        <button type="button" className="min-h-[24px] underline-offset-4 hover:underline" onClick={pill === 'down' ? askWhyTheAgentIsUnreachable : askTheInstalledAgent}>
          {AGENT_PILL_COPY[pill]}
        </button>
      ) : (
        <span>{AGENT_PILL_COPY[pill]}</span>
      )}
    </div>
  );
}
