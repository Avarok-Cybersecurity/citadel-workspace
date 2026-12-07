/**
 * Says that the installed agent's changes are not being copied back into this browser
 * (lib/mobile-onboarding/mirror-status.ts). Its own notice, apart from transport readiness: the
 * page still works; what is at risk is the browser's copy, should the installed agent stop. Hidden
 * until the copying recovers, then a new failure is news again.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { MirrorStatus, MirrorStatusSource } from '@/lib/mobile-onboarding/mirror-status';

const COPY: typeof AGENT_SETUP_COPY.notCopying = AGENT_SETUP_COPY.notCopying;
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function MirrorStatusNotice({ status }: { status: MirrorStatusSource }): JSX.Element | null {
  const now: MirrorStatus = useSyncExternalStore(status.subscribe, status.get);
  const [hidden, setHidden] = useState<boolean>(false);
  useEffect(() => status.subscribe((): void => { if (status.get().kind !== 'not-copying') setHidden(false); }), [status]);
  if (now.kind !== 'not-copying' || hidden) return null;
  return (
    <div data-testid="agent-not-copying" role="status" className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-md items-center gap-2 rounded-md border border-border bg-background pl-4 text-sm text-foreground shadow-md">
      <p className="flex-1 py-2">{COPY.notice}</p>
      <button type="button" aria-label={COPY.dismissLabel} onClick={(): void => setHidden(true)} className={TARGET}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

