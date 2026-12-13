import React, { lazy, Suspense, useState, useEffect, useRef, useCallback, type LazyExoticComponent } from "react";
import { useRetry } from "@/hooks/use-retry";
import { useEventListener } from "@/hooks/use-event-listener";
import { websocketService } from "@/lib/websocket-service";
import { useRetryCountdown } from './use-retry-countdown';
import { runAsyncSetup } from '@/lib/utils/async-utils';
import { debugLog } from '@/lib/debug-config';
import { type ConnectionRetryModalProps } from './connection-retry-types';
import type { ConnectionProblem as ConnectionProblemComponent } from './connection/ConnectionProblem';

const ConnectionProblem: LazyExoticComponent<typeof ConnectionProblemComponent> = lazy(() =>
  import('./connection/ConnectionProblem').then((m) => ({ default: m.ConnectionProblem })));

/** When the failure on screen happened, as Technical details says it ("Last tried 10:42:07"). */
function clockTime(at: Date): string {
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/**
 * The agent-connection dialog: one state per problem (lib/connection-states/connection-states.ts),
 * one sentence, one button. Retries run silently on the backoff; nothing counts out loud.
 */
export const ConnectionRetryModal: React.FC<ConnectionRetryModalProps> = ({
  isOpen,
  onClose,
  errorMessage,
  onRetry,
  maxRetries = 10,
  maxBackoffSeconds = 300,
  navigatorRef,
}) => {
  const [hasInitialized, setHasInitialized] = useState(false);

  const retryFnRef: React.MutableRefObject<(() => Promise<unknown>) | null> = useRef<(() => Promise<unknown>) | null>(null);
  const retryInProgressRef: React.MutableRefObject<boolean> = useRef(false);
  const executeFnRef: React.MutableRefObject<(() => Promise<unknown>) | null> = useRef<(() => Promise<unknown>) | null>(null);

  const retryOperation: () => Promise<true | void> = useCallback(async (): Promise<true | void> => {
    if (onRetry) {
      return onRetry();
    }
    websocketService.reset();
    await websocketService.init();
    return true;
  }, [onRetry]);

  const {
    attempt,
    execute,
    retry: retryConnection,
    isLoading,
    error,
    reset: resetAttempts,
  } = useRetry(
    retryOperation,
    {
      maxRetries,
      retryDelay: 0,
      // No toast: the agent coming back says "Connected" in the pill (lib/reconnect/agent-restart.ts).
      onSuccess: () => onClose(),
      onError: (error) => {
        debugLog('ConnectionRetryModal', 'Connection retry failed:', error);
      },
      onRetry: (attemptNum) => {
        debugLog('ConnectionRetryModal', `Retry attempt ${attemptNum} of ${maxRetries}`);
      }
    }
  );

  useEffect(() => {
    retryFnRef.current = retryConnection;
    executeFnRef.current = execute;
  }, [retryConnection, execute]);

  useEffect(() => {
    if (isOpen && !hasInitialized && attempt === 0) {
      setHasInitialized(true);
      const executeFn: (() => Promise<unknown>) | null = executeFnRef.current;
      if (executeFn) {
        runAsyncSetup(() => executeFn());
      }
    }

    if (!isOpen && hasInitialized) {
      setHasInitialized(false);
    }
  }, [isOpen, hasInitialized, attempt]);

  // Still drives the automatic retries; its countdown is no longer shown (silence is the retry UI).
  const { resetCountdown } = useRetryCountdown({
    isOpen, isLoading, attempt, maxRetries, maxBackoffSeconds, retryFnRef, retryInProgressRef,
  });

  // 'on-ws-connection-success' is what the socket layer actually emits; this
  // listened for 'connection-success', which nothing emits, so a connection
  // recovered by any other path never closed the modal. Resetting the counter
  // is the other half: `maxRetries` is a per-OUTAGE budget, but reset was never
  // called, so it accumulated across the tab's lifetime — after ten failures
  // spread over hours, every later disconnection opened a modal with Retry
  // already disabled and no recovery but a reload.
  useEventListener('on-ws-connection-success', () => {
    resetAttempts();
    onClose();
  }, [onClose, resetAttempts]);

  const handleManualRetry = (): void => {
    resetCountdown();
    // `maxRetries` bounds the MACHINE's patience; it was never meant to bound
    // the person's. A laptop asleep through ten backed-off attempts -- about 18
    // minutes -- woke into a modal whose Retry button refused to retry, on a
    // connection that was by then very likely fine, with a reload as the only
    // way out.
    //
    // Enabling the button is not enough on its own. `retry` keeps incrementing
    // `attempt` and refuses once it passes `maxRetries` (use-retry), so with it
    // the button would work exactly once more and then be dead again. A manual
    // press past the budget starts a fresh series instead, which also lets the
    // automatic countdown pick back up.
    const exhausted: boolean = attempt >= maxRetries;
    const retryFn: (() => Promise<unknown>) | null = exhausted ? executeFnRef.current : retryFnRef.current;
    if (retryFn && !retryInProgressRef.current) {
      retryInProgressRef.current = true;
      runAsyncSetup(async () => {
        try {
          await retryFn();
        } finally {
          retryInProgressRef.current = false;
        }
      });
    }
  };

  // The raw failure moves to Technical details; when it changed is when it was last tried.
  const rawFailure: string | null = error?.message ?? errorMessage ?? null;
  const [failedAt, setFailedAt] = useState<Date>(() => new Date());
  useEffect(() => { setFailedAt(new Date()); }, [rawFailure, attempt]);

  if (!isOpen) return null;
  return (
    // Loaded when it first opens: the landing page carries the retry logic, not every state's copy.
    <Suspense fallback={null}>
      <ConnectionProblem
        onClose={onClose}
        navigatorRef={navigatorRef}
        failure={rawFailure === null ? null : { message: rawFailure, at: clockTime(failedAt) }}
        busy={isLoading}
        retry={handleManualRetry}
      />
    </Suspense>
  );
};
