import { useEffect, useState } from 'react';
import { agentLossNotice, isWithinGrace, type AgentLossNotice } from '@/lib/reconnect/agent-restart';

/**
 * Where a lost agent stands in its escalation (lib/reconnect/agent-restart.ts).
 *
 * State, not useSyncExternalStore: what it holds back (the retry dialog) is state cleared by the
 * same connection event, and React renders a store's change before it. The dialog then flashed up
 * over the recovery, taking the keyboard with it.
 */
export function useAgentLossNotice(): AgentLossNotice {
  const [notice, setNotice] = useState<AgentLossNotice>(agentLossNotice.get);
  useEffect((): (() => void) => {
    const read = (): void => setNotice(agentLossNotice.get());
    read();
    return agentLossNotice.subscribe(read);
  }, []);
  return notice;
}

/** Whether a lost agent is still in its grace: nothing, then the pill, but not yet the dialog. */
export function useAgentRestarting(): boolean {
  return isWithinGrace(useAgentLossNotice());
}
