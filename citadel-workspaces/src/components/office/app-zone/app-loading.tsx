/**
 * What an app's place shows until the app has drawn: the loader, and, when it takes
 * long, that said with "Try again" (the boundary starts the app anew). It lies
 * over the app's own canvas, which already has its size, so nothing moves when it goes.
 */
import { useEffect, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Conduit } from '@/components/loading/Conduit';

/** A running app that has drawn nothing by now is shown as it is: it may have nothing to draw. */
export const FIRST_FRAME_MS: number = 3000;

export type HostState = 'starting' | 'running' | 'stopped';

export interface HostShows { readonly state: HostState; readonly drawn: boolean }

const same = (a: HostShows, b: HostShows): boolean => a.state === b.state && a.drawn === b.drawn;

/** What the mounted host shows (zone-surface.ts `data-app-state`, `data-app-drawn`). */
export function useHostShows(host: RefObject<HTMLDivElement>): HostShows {
  const [shows, setShows] = useState<HostShows>({ state: 'starting', drawn: false });
  useEffect(() => {
    const el: HTMLDivElement | null = host.current;
    if (el === null) return undefined;
    const read = (): void => {
      const s: string | undefined = el.dataset.appState;
      const next: HostShows = { state: s === 'running' || s === 'stopped' ? s : 'starting', drawn: el.dataset.appDrawn === 'true' };
      setShows((was: HostShows): HostShows => (same(was, next) ? was : next));
    };
    const watch: MutationObserver = new MutationObserver(read);
    watch.observe(el, { attributes: true, attributeFilter: ['data-app-state', 'data-app-drawn'] });
    read();
    return (): void => watch.disconnect();
  }, [host]);
  return shows;
}

function useAfter(ms: number, counting: boolean): boolean {
  const [passed, setPassed] = useState<boolean>(false);
  useEffect(() => {
    setPassed(false);
    if (!counting) return undefined;
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setPassed(true), ms);
    return (): void => clearTimeout(timer);
  }, [ms, counting]);
  return passed;
}

/** Fills its positioned parent. `onRetry` is offered once it takes long. */
export function AppSkeleton({ label, onRetry }: { label: string; onRetry: () => void }): JSX.Element {
  return (
    <div className="app-skeleton absolute inset-0 flex justify-center overflow-auto bg-background p-[8px]" data-testid="app-page-skeleton">
      <Conduit place="panel" says={label} words="drawn" detail={null} progress={null} failed={false} actions={null}
        actionsWhenLong={<Button variant="outline" className="min-h-[44px]" onClick={onRetry} data-testid="app-loading-retry">Try again</Button>}
      />
    </div>
  );
}

/** Over a mounted app's canvas until its first frame, or until it shows something of its own (`covered`). */
export function AppStarting({ name, shows, covered, onRetry }: { name: string; shows: HostShows; covered: boolean; onRetry: () => void }): JSX.Element | null {
  const blank: boolean = shows.state === 'running' && !shows.drawn;
  const waited: boolean = useAfter(FIRST_FRAME_MS, blank);
  if (covered || shows.state === 'stopped' || (shows.state === 'running' && (shows.drawn || waited))) return null;
  return <AppSkeleton label={`Starting ${name}…`} onRetry={onRetry} />;
}
