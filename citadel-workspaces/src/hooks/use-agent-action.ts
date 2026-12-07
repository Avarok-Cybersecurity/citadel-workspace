import { useCallback, useRef, useState } from 'react';

/**
 * The loading state of a control that waits on the agent: sign in, register, send, join.
 *
 * Pending from the press until the agent's answer settles, whatever the transport was doing
 * when the press came: a press made while the transport is still being chosen waits in the
 * request queue (agent-request-queue.ts), and the control says so instead of looking idle. A
 * failure, the transport's included, rejects through `run`, so the caller shows it; nothing
 * here can leave the control spinning.
 *
 * A second press while one is pending is refused here as well as by `disabled`: a double click
 * lands before React has re-rendered the button, and would have sent the request twice.
 */
export interface AgentAction {
  readonly pending: boolean;
  /** Runs `action` unless one is already pending; `undefined` means it was refused as a repeat. */
  run<T>(action: () => Promise<T>): Promise<T | undefined>;
}

export function useAgentAction(): AgentAction {
  const [pending, setPending] = useState<boolean>(false);
  const inFlight: React.MutableRefObject<boolean> = useRef<boolean>(false);

  const run: AgentAction['run'] = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current) return undefined;
    inFlight.current = true;
    setPending(true);
    try {
      return await action();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, []);

  return { pending, run };
}
