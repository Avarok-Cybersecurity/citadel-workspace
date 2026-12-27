/**
 * Whether the view held is still what the agent reports: until its time is up, or this browser
 * loses the agent. The next view starts again.
 */
import { useEffect, useState } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import type { AgentSocketState } from '@/lib/multi-instance/agent-socket-state';

export function useReportStanding(receivedAtMs: number, standsForMs: number | null): boolean {
  // The arrival time of the view that ran out, so a newer view stands from its first render.
  const [ranOut, setRanOut] = useState<number | null>(null);
  useEffect((): (() => void) => {
    const end = (): void => setRanOut(receivedAtMs);
    const timer: ReturnType<typeof setTimeout> | null = standsForMs === null ? null : setTimeout(end, Math.max(0, receivedAtMs + standsForMs - Date.now()));
    const onSocket = (socket: AgentSocketState): void => { if (!socket.up) end(); };
    eventEmitter.on('agent-socket-state', onSocket);
    return (): void => {
      if (timer !== null) clearTimeout(timer);
      eventEmitter.off('agent-socket-state', onSocket);
    };
  }, [receivedAtMs, standsForMs]);
  return ranOut !== receivedAtMs;
}
