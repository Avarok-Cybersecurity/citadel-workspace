import { Check, Loader2 } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { useServiceHealth } from '@/hooks/use-service-health';
import { useUnreadBrowserStore } from '@/hooks/use-unread-browser-store';
import { useAgentLossNotice } from '@/hooks/use-agent-restarting';
import { useLoopbackAccess } from '@/hooks/use-loopback-access';
import { useAgentRequired } from '@/lib/onboarding/agent-optional';
import { askWhyTheAgentIsUnreachable } from '@/lib/agent-attention';
import { pageLoopbackDials, type LoopbackAccess } from '@/lib/loopback-permission';
import { AGENT_PILL_COPY, agentPill, type AgentPill } from '@/lib/connection-states/agent-pill';
import type { AgentLossNotice } from '@/lib/reconnect/agent-restart';

const reloadPage = (): void => window.location.reload();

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
 * role="status", polite, and never focused: what is being typed is not lost to it. `permissions`:
 * the browser's (the app passes `navigator.permissions`), for Chrome's loopback permission.
 */
export function AgentConnectionPill({ permissions }: { permissions: Permissions | undefined }): JSX.Element | null {
  const notice: AgentLossNotice = useAgentLossNotice();
  const { isOnline } = useOnlineStatus();
  const { isHealthy } = useServiceHealth();
  // Not on a page that works without the agent (creating a workspace), nor while the page waits on
  // this browser's own store: that agent answered, and its notice offers the way on.
  const agentRequired: boolean = useAgentRequired();
  const agentAnswered: boolean = useUnreadBrowserStore();
  // Granting reloads, as the setup panel does: a dial that waited on the prompt stays stuck.
  const loopback: LoopbackAccess = useLoopbackAccess(permissions, pageLoopbackDials, reloadPage);
  const pill: AgentPill = agentPill({ notice, healthy: isHealthy, loopback });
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
      {pill === 'down' ? (
        <button type="button" className="min-h-[24px] underline-offset-4 hover:underline" onClick={askWhyTheAgentIsUnreachable}>
          {AGENT_PILL_COPY.down}
        </button>
      ) : (
        <span>{AGENT_PILL_COPY[pill]}</span>
      )}
    </div>
  );
}
