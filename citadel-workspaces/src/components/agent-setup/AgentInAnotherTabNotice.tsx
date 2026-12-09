/**
 * Says that this tab follows another: its in-page agent was refused because another tab's agent
 * holds this browser's store (lib/mobile-onboarding/held-store.ts), so it reaches that agent
 * through that tab. A state rather than an event, so it stays until hidden or the tab leads again.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { TransportReadiness, TransportReadinessSource } from '@/lib/mobile-onboarding/transport-readiness';

const COPY: typeof AGENT_SETUP_COPY.anotherTab = AGENT_SETUP_COPY.anotherTab;
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function AgentInAnotherTabNotice({ readiness }: { readiness: TransportReadinessSource }): JSX.Element | null {
  const now: TransportReadiness = useSyncExternalStore(readiness.subscribe, readiness.get);
  const following: boolean = now.kind === 'following';
  const [hidden, setHidden] = useState<boolean>(false);
  // Hidden for this time of following only: following again is news again, even between renders.
  useEffect(() => readiness.subscribe((): void => { if (readiness.get().kind !== 'following') setHidden(false); }), [readiness]);
  if (!following || hidden) return null;
  return (
    <div data-testid="agent-in-another-tab" role="status" className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-md items-center gap-2 rounded-md border border-border bg-background pl-4 text-sm text-foreground shadow-md">
      <p className="flex-1 py-2">{COPY.notice}</p>
      <button type="button" aria-label={COPY.dismissLabel} onClick={(): void => setHidden(true)} className={TARGET}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
