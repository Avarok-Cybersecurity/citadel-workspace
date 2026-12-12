/**
 * Loads Home's reading of today's events (TodayEvents.tsx) by dynamic import after first paint, as
 * the Calendar's background work is loaded: none of it, nor the Calendar's core, is on Home's
 * critical path. A chunk that does not load is said, and the strip goes on with unread alone.
 */
import { useEffect, useState, type ComponentType } from 'react';
import type { TodayEventsProps } from './TodayEvents';

export function TodayEventsLoader(props: TodayEventsProps): JSX.Element | null {
  const [Loaded, setLoaded] = useState<ComponentType<TodayEventsProps> | null>(null);
  useEffect(() => {
    let live: boolean = true;
    import('./TodayEvents').then((m: typeof import('./TodayEvents')): void => {
      if (live) setLoaded(() => m.default);
    }, (error: unknown): void => console.error("[home] today's events could not load; the catch-up strip shows unread only", error));
    return (): void => { live = false; };
  }, []);
  return Loaded === null ? null : <Loaded {...props} />;
}
