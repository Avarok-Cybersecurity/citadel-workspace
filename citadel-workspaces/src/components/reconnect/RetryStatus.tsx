import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { retryAnnouncement, retryCopy, secondsLeft, type ShownRetryProgress } from '@/lib/reconnect/retry-progress';

/**
 * One retry the agent is making for this session: "Reconnecting (attempt 3, next try in 8s)",
 * counting down. The countdown is hidden from screen readers; a polite live region says each
 * attempt once instead, so a reader is not interrupted every second.
 */
export function RetryStatus({ progress, className }: { progress: ShownRetryProgress; className?: string }): JSX.Element {
  const [now, setNow] = useState<number>(() => Date.now());
  const counting: boolean = progress.nextAt !== null && secondsLeft(progress.nextAt, now) > 0;
  useEffect(() => {
    setNow(Date.now());
  }, [progress]);
  useEffect(() => {
    if (!counting) return;
    const timer: ReturnType<typeof setInterval> = setInterval((): void => setNow(Date.now()), 1000);
    return (): void => clearInterval(timer);
  }, [counting]);
  return (
    <div data-testid="retry-status" data-target={progress.target} className={['flex items-center justify-center gap-2', className ?? ''].join(' ')}>
      <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span aria-hidden="true" data-testid="retry-status-text">{retryCopy(progress, now)}</span>
      <span role="status" aria-live="polite" className="sr-only" data-testid="retry-status-announcement">{retryAnnouncement(progress)}</span>
    </div>
  );
}
