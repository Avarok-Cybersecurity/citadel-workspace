/**
 * "Allow access to Citadel Agent" in the app (owner-approved 2026-12-14): the card's action as a
 * primary pill under the top bar, breathing like it (allow-access.css). While the in-page agent works
 * its × puts it away for the page. Waiting, it says so; granted, "Access allowed" until it folds.
 * The ids are the older prompt pill's, which the specs and gates address.
 */
import { Check, Loader2, Plug, X } from 'lucide-react';
import { AGENT_PILL_COPY } from '@/lib/connection-states/agent-pill';
import { ALLOW_ACCESS_COPY } from './allow-access-copy';
import { pressAllowAccess } from './press-allow-access';
import '@/styles/allow-access.css';

export type AllowPillView = 'idle' | 'waiting' | 'granted';

export const PILL_PLACE: string = 'fixed left-1/2 z-banner -translate-x-1/2 top-[calc(var(--app-top,0px)+var(--app-header-height,0px)+var(--offline-banner-height,0px)+var(--agent-strip-height,0px)+12px)]';

const LABEL: Record<AllowPillView, string> = { idle: ALLOW_ACCESS_COPY.action, waiting: ALLOW_ACCESS_COPY.waiting, granted: ALLOW_ACCESS_COPY.granted };

export function AllowAccessPill({ view, putAway }: { view: AllowPillView; putAway: (() => void) | null }): JSX.Element {
  const tone: string = view === 'granted' ? 'bg-success text-success-foreground' : view === 'waiting' ? 'border border-primary-accent/60 bg-card text-foreground' : 'bg-primary text-primary-foreground';
  return (
    <div role="status" aria-live="polite" data-testid="agent-prompt-pill" data-pill="prompt" data-ask={view}
      className={`${PILL_PLACE} allow-access-pill flex h-[40px] max-w-[calc(100vw-32px)] items-center gap-[10px] whitespace-nowrap rounded-full ${putAway ? 'pl-[16px] pr-[6px]' : 'px-[16px]'} text-[14px] font-semibold shadow-lg ${tone}`}>
      {view === 'waiting' && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary-accent" aria-hidden="true" />}
      {view === 'granted' && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {view === 'idle' ? (
        <button type="button" aria-label={LABEL.idle} className="inline-flex min-h-[32px] items-center gap-[8px]" onClick={pressAllowAccess}>
          <Plug className="h-4 w-4 shrink-0" aria-hidden="true" />{LABEL.idle}
          <small className="text-[13px] font-normal opacity-80 max-sm:hidden">{ALLOW_ACCESS_COPY.nextShort}</small>
        </button>
      ) : (
        <span>{LABEL[view]}</span>
      )}
      {putAway && view === 'idle' && (
        <button type="button" data-testid="agent-prompt-dismiss" aria-label={AGENT_PILL_COPY.dismissLabel} onClick={putAway}
          className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-primary-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-[14px] w-[14px]" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
