/**
 * Says that the desktop agent is not running and Citadel runs in this browser instead
 * (lib/mobile-onboarding/agent-presence.ts), with the way to start or install it. A state rather
 * than an event, so it stays until hidden or the page is back on the installed agent; it is news
 * again the next time the browser takes over. Where the agent runs and turned this page away
 * (lib/mobile-onboarding/agent-refusal.ts) it says that instead, and offers no install.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { showsInBrowserNotice } from '@/lib/mobile-onboarding/in-browser-notice';
import { requestBugReport } from '@/lib/bug-report/request';
import { IfItKeepsHappening } from '@/components/connection/IfItKeepsHappening';
import type { ValueStore } from '@/lib/value-store';
import { AgentDownloadLink } from './AgentDownloadLink';

const COPY: typeof AGENT_SETUP_COPY.inBrowser = AGENT_SETUP_COPY.inBrowser;
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export interface AgentInBrowserNoticeProps {
  readonly mode: ValueStore<AgentMode>;
  readonly refuses: ValueStore<boolean>;
  readonly computer: boolean;
  /** Whether an installed agent ever answered in this browser; read again each time the browser takes over. */
  readonly installedKnownHere: () => Promise<boolean>;
}

export function AgentInBrowserNotice({ mode, refuses, computer, installedKnownHere }: AgentInBrowserNoticeProps): JSX.Element | null {
  const now: AgentMode = useSyncExternalStore(mode.subscribe, mode.get);
  const refused: boolean = useSyncExternalStore(refuses.subscribe, refuses.get);
  const [known, setKnown] = useState<boolean>(false);
  const [hidden, setHidden] = useState<boolean>(false);
  useEffect(() => {
    if (now !== 'worker' || !computer) return undefined;
    setHidden(false);
    let current: boolean = true;
    installedKnownHere().then(
      (answered: boolean): void => { if (current) setKnown(answered); },
      (error: unknown): void => { console.error('Reading whether the Citadel agent answered in this browser failed', error); },
    );
    return (): void => { current = false; };
  }, [now, computer, installedKnownHere, refused]);
  if (!showsInBrowserNotice({ computer, mode: now, installedKnownHere: known, refused, hidden })) return null;
  return (
    <div data-testid="agent-in-browser" role="status" className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-md items-center gap-2 rounded-md border border-border bg-background pl-4 text-sm text-foreground shadow-md">
      <p className="flex-1 py-2">
        {refused ? COPY.refused : COPY.notice}{' '}
        {refused
          ? <span className="block"><IfItKeepsHappening onReport={(opener: HTMLElement): void => requestBugReport('agent-in-browser', opener)} /></span>
          : <AgentDownloadLink>{COPY.link}</AgentDownloadLink>}
      </p>
      <button type="button" aria-label={COPY.dismissLabel} onClick={(): void => setHidden(true)} className={TARGET}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
