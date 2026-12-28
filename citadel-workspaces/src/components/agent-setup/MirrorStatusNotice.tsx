/**
 * Says that the installed agent's changes are not being copied back into this browser
 * (lib/mobile-onboarding/mirror-status.ts), in the words that are true of why
 * (lib/mobile-onboarding/mirror-notice.ts): an update in flight is said as an update, at once; any
 * other reason plainly, once it has lasted. A toast, in the stack every transient notice shares, apart from transport readiness: the
 * page still works; what is at risk is the browser's copy, should the installed agent stop. Hidden
 * until the copying recovers, then a new failure is news again.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { restartPhase } from '@/lib/agent-update/restart-phase';
import { RESTART_DEADLINE_MS, type RestartPhase } from '@/lib/agent-update/restart-flow';
import { mirrorNotice, updateInFlight, UPDATE_LANDING_COPY, type MirrorNotice } from '@/lib/mobile-onboarding/mirror-notice';
import { refusedAs } from '@/lib/mobile-onboarding/refusal-detail';
import type { MirrorStatus, MirrorStatusSource } from '@/lib/mobile-onboarding/mirror-status';
import { updateProgress, type UpdateProgress } from '@/lib/pwa/update-progress';
import { AGENT_GRACE_MS } from '@/lib/reconnect/agent-grace';
import { agentSide } from '@/lib/update/agent-side';
import { useUpdateSurface } from '@/components/update/use-update-surface';
import type { AgentSide } from '@/lib/update/update-surface';

const COPY: typeof AGENT_SETUP_COPY.notCopying = AGENT_SETUP_COPY.notCopying;
/** How long mirrors must fail, with no update behind it, before it is said: the grace an absent agent gets. */
export const MIRROR_NOTICE_GRACE_MS: number = AGENT_GRACE_MS;
/** How long failing mirrors are put down to an update in flight: as long as an agent's restart may take. */
export const UPDATE_LANDING_FOR_MS: number = RESTART_DEADLINE_MS;
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Whether an update is in flight, from the window's update stores. */
function useUpdateInFlight(): boolean {
  const phase: RestartPhase = useSyncExternalStore(restartPhase.subscribe, restartPhase.get);
  const press: UpdateProgress = useSyncExternalStore(updateProgress.subscribe, updateProgress.get);
  const agent: AgentSide = useSyncExternalStore(agentSide.subscribe, agentSide.get);
  return updateInFlight({
    restarting: phase.kind === 'restarting' || agent.restarting,
    pressRunning: press.kind === 'running',
    mismatch: agent.compat === 'out-of-step' || agent.compat === 'agent-too-old',
  });
}

export function MirrorStatusNotice({ status }: { status: MirrorStatusSource }): null {
  const now: MirrorStatus = useSyncExternalStore(status.subscribe, status.get);
  const updating: boolean = useUpdateInFlight();
  const bannerShown: boolean = useUpdateSurface().kind !== 'none';
  const [hidden, setHidden] = useState<boolean>(false);
  const failing: boolean = now.kind === 'not-copying';
  // When the failing began, and the clock as last read.
  const [since, setSince] = useState<number | null>(null);
  const [clock, setClock] = useState<number>((): number => Date.now());
  useEffect(() => status.subscribe((): void => { if (status.get().kind !== 'not-copying') setHidden(false); }), [status]);
  useEffect(() => {
    if (!failing) {
      setSince(null);
      return undefined;
    }
    const began: number = Date.now();
    setSince(began);
    setClock(began);
    // Read the clock again when the grace ends, and when an update can no longer be the reason.
    const timers: number[] = [MIRROR_NOTICE_GRACE_MS, UPDATE_LANDING_FOR_MS].map((ms: number): number => window.setTimeout((): void => setClock(Date.now()), ms));
    return (): void => timers.forEach((timer: number): void => window.clearTimeout(timer));
  }, [failing]);
  const said: MirrorNotice = mirrorNotice({ failing, failingSinceMs: since, updateInFlight: updating, updateBannerShown: bannerShown, pageOutdated: now.kind === 'not-copying' && refusedAs(now.error, 'PageOutdated'), nowMs: clock, graceMs: MIRROR_NOTICE_GRACE_MS, updateWindowMs: UPDATE_LANDING_FOR_MS });
  const shown: MirrorNotice = hidden ? 'none' : said;
  // A toast, in the one place every transient notice takes (ui/sonner.tsx): not a second spot of its own.
  // Each showing gets its own id: Sonner keeps a dismissed id and drops a later toast that reuses it.
  const showing: MutableRefObject<string | null> = useRef<string | null>(null);
  const showings: MutableRefObject<number> = useRef<number>(0);
  useEffect(() => {
    if (shown === 'none') {
      if (showing.current !== null) toast.dismiss(showing.current);
      showing.current = null;
      return;
    }
    showings.current += 1;
    const id: string = showing.current ?? `${MIRROR_TOAST_ID}-${showings.current}`;
    showing.current = id;
    toast.custom((): JSX.Element => <MirrorToast said={shown} onHide={(): void => setHidden(true)} />, { id, duration: Infinity });
  }, [shown]);
  useEffect(() => (): void => { if (showing.current !== null) toast.dismiss(showing.current); }, []);
  return null;
}

/** The toast's id, before the showing's number: one at a time, its words replaced in place. */
const MIRROR_TOAST_ID: string = 'agent-not-copying';

const SAID: Record<Exclude<MirrorNotice, 'none'>, string> = { 'update-landing': UPDATE_LANDING_COPY, 'page-outdated': COPY.pageOutdated, 'not-copying': COPY.notice };

function MirrorToast({ said, onHide }: { said: Exclude<MirrorNotice, 'none'>; onHide: () => void }): JSX.Element {
  return (
    <div data-testid="agent-not-copying" data-reason={said} role="status" className="flex w-full items-center gap-2 rounded-md border border-border bg-background pl-4 text-sm text-foreground shadow-lg">
      <p className="flex-1 py-2">{SAID[said]}</p>
      <button type="button" aria-label={COPY.dismissLabel} onClick={onHide} className={TARGET}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
