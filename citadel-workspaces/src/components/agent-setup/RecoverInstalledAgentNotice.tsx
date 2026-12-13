/**
 * A Citadel Agent is known on this computer but this page could not reach it: every stored
 * certificate hash failed (the page was not opened for longer than the agent's rotation window,
 * or the agent was reinstalled), or it stopped answering. The page does not take the accounts over
 * by itself (installed-agent-evidence.ts); it says the one thing that fixes it, opening Citadel
 * from the menu bar, which opens the site with a fresh `#wt=` link.
 *
 * Where the browser's local-network permission is what is in the way (Chrome reads `prompt` or
 * `denied`), LoopbackPermissionNotice says so instead, and this stays hidden.
 */
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { menuBarRecoveryState, type AgentProblemState } from '@/lib/agent-problem-state';
import { useLoopbackAccess } from '@/hooks/use-loopback-access';
import { useCoversBottom } from '@/hooks/use-bottom-notice-inset';
import type { BottomNoticeInset } from '@/lib/bottom-notice-inset';
import type { LoopbackAccess, LoopbackDialLedger } from '@/lib/loopback-permission';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import type { ValueStore } from '@/lib/value-store';

const COPY: typeof AGENT_SETUP_COPY.recoverAgent = AGENT_SETUP_COPY.recoverAgent;
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const FOCUS: string = 'rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const TARGET: string = `inline-flex min-h-[44px] items-center justify-center ${FOCUS}`;

export interface RecoverInstalledAgentNoticeProps {
  readonly recovery: ValueStore<RecoveryState>;
  readonly permissions: Permissions | undefined;
  readonly dials: LoopbackDialLedger;
  readonly isComputer: boolean;
  /** Choose the transport again now (the menu-bar link may have been opened in this tab meanwhile). */
  readonly tryAgain: () => Promise<void>;
  /** The person's explicit choice: run the agent in this tab, taking the accounts over. */
  readonly useBrowser: () => void;
  readonly reload: () => void;
  readonly inset: BottomNoticeInset;
}

type Trying = 'idle' | 'trying' | 'still-not-found';

/**
 * Renders the menu-bar recovery state (lib/agent-problem-state.ts) until the connection modal
 * takes it over: the modal renders the same value, so only this placement goes away.
 */
export function RecoverInstalledAgentNotice(p: RecoverInstalledAgentNoticeProps): JSX.Element | null {
  const state: RecoveryState = useSyncExternalStore(p.recovery.subscribe, p.recovery.get);
  const access: LoopbackAccess = useLoopbackAccess(p.permissions, p.dials, (): void => p.reload());
  const [trying, setTrying] = useState<Trying>('idle');
  const ref = useRef<HTMLElement | null>(null);
  const shown: boolean = p.isComputer && state === 'needed' && access !== 'prompt' && access !== 'denied';
  useCoversBottom('recover-installed-agent', ref, shown, p.inset);
  const { tryAgain, recovery, useBrowser } = p;
  const problem: AgentProblemState = useMemo(() => menuBarRecoveryState({
    tryAgain: (): void => {
      setTrying('trying');
      tryAgain().then(
        (): void => setTrying(recovery.get() === 'needed' ? 'still-not-found' : 'idle'),
        (): void => setTrying('still-not-found'),
      );
    },
    useBrowser,
  }), [tryAgain, recovery, useBrowser]);
  if (!shown) return null;
  return (
    <section ref={ref} data-testid="recover-installed-agent" data-problem={problem.id} aria-label={problem.title} className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-md rounded-md border border-border bg-background px-4 py-3 text-sm text-foreground shadow-md">
      <h2 className="font-medium">{problem.title}</h2>
      <p className="mt-1 text-muted-foreground">{problem.sentence}</p>
      {trying === 'still-not-found' && <p role="status" className="mt-1 text-muted-foreground">{COPY.stillNotFound}</p>}
      <button type="button" onClick={problem.primary.run} disabled={trying === 'trying'} data-testid="recover-installed-agent-retry" className={`${TARGET} mt-2 px-3 bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60`}>
        {trying === 'trying' ? COPY.trying : problem.primary.label}
      </button>
      <details className="mt-2">
        <summary className={`${FOCUS} min-h-[44px] cursor-pointer py-3 text-muted-foreground hover:text-foreground`}>{COPY.otherOptions}</summary>
        {problem.collapsed.map((action) => (
          <div key={action.label}>
            <button type="button" onClick={action.run} data-testid="recover-installed-agent-use-browser" className={`${TARGET} text-muted-foreground underline-offset-4 hover:text-foreground hover:underline`}>
              {action.label}
            </button>
            {action.consequence !== null && <p className="text-[12px] text-muted-foreground">{action.consequence}</p>}
          </div>
        ))}
      </details>
    </section>
  );
}
