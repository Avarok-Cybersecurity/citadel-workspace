/**
 * What a window shows, held apart from the desktop: contents that fail to draw say so in their own
 * window, with a way to draw them again, and everything beside them goes on. Without it one window's
 * error ends the whole app (AppErrorBoundary.tsx).
 */
import { useState, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { errorLog } from '@/lib/debug-config';

export function WindowGuard({ children }: { children: ReactNode }): JSX.Element {
  const [attempt, setAttempt] = useState<number>(0);
  const failed: JSX.Element = (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-[12px] bg-background p-[24px] text-center text-foreground" data-testid="desk-window-failed">
      <p className="text-[15px] font-semibold">This window ran into a problem</p>
      <p className="max-w-[320px] text-[14px] text-muted-foreground">The rest of your workspace is not affected. If it happens again, close the window or reload the page.</p>
      <Button type="button" className="min-h-[44px]" onClick={(): void => setAttempt((n: number): number => n + 1)}>Try again</Button>
    </div>
  );
  return (
    <ErrorBoundary key={attempt} fallback={failed} onError={(error: Error, info: ErrorInfo): void => errorLog('WindowGuard', 'A window could not be drawn', error, info.componentStack)}>
      {children}
    </ErrorBoundary>
  );
}
