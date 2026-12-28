import { useEffect, useState, useSyncExternalStore } from 'react';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { canReloadAnyway, lastResortAt } from '@/lib/pwa/last-resort-reload';

const TICK_MS: number = 250;

/** Whole seconds until this page's call is ended by its reload; null while nothing will end it. */
function callEndsInSeconds(now: number): number | null {
  const at: number | null = lastResortAt.get();
  return at === null || !canReloadAnyway(browserSessionStorage()) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** In a call, while a reload this page cannot do without is a minute away: why the call will end, and in how many seconds. */
export function CallEndsNotice(): JSX.Element | null {
  const at: number | null = useSyncExternalStore(lastResortAt.subscribe, lastResortAt.get);
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect((): (() => void) | undefined => {
    const read = (): void => setSeconds(callEndsInSeconds(Date.now()));
    read();
    if (at === null) return undefined;
    const timer: number = window.setInterval(read, TICK_MS);
    return (): void => window.clearInterval(timer);
  }, [at]);
  if (at === null || seconds === null) return null;
  return (
    <div role="status" data-notice data-testid="call-ends-notice" className="border-b border-border bg-card px-4 py-2 text-[13px] leading-[18px] text-foreground">
      {/* Announced once; the running clock is for the eye. */}
      <span className="sr-only">Citadel has to reload to update. This call is about to end.</span>
      <span aria-hidden="true">Citadel has to reload to update. This call ends in <b className="font-semibold tabular-nums">{seconds} {seconds === 1 ? 'second' : 'seconds'}</b>.</span>
    </div>
  );
}
