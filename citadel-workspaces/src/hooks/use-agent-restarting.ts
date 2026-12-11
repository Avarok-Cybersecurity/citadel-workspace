import { useEffect, useState } from 'react';
import { agentRestarting } from '@/lib/reconnect/agent-restart';

/**
 * Whether a lost agent is still in its first moments (lib/reconnect/agent-restart.ts).
 *
 * State, not useSyncExternalStore: what it holds back (the retry dialog, the agent-down banner) is
 * state cleared by the same connection event, and React renders a store's change before it. The
 * dialog then flashed up over the recovery, taking the keyboard with it.
 */
export function useAgentRestarting(): boolean {
  const [restarting, setRestarting] = useState<boolean>(agentRestarting.get);
  useEffect((): (() => void) => {
    const read = (): void => setRestarting(agentRestarting.get());
    read();
    return agentRestarting.subscribe(read);
  }, []);
  return restarting;
}
