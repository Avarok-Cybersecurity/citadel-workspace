import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import type { MachineView } from '@/lib/about/figures';
import { watchMachine } from '@/lib/about/watch-machine';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { AboutPorts } from './about-ports';

/** This computer's figures while `root` is on screen (lib/about/watch-machine.ts). */
export function useMachine(ports: AboutPorts, root: RefObject<HTMLElement>): MachineView {
  const [view, setView] = useState<MachineView>({ kind: 'asking' });
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  useEffect((): (() => void) | undefined => {
    const element: HTMLElement | null = root.current;
    return element === null ? undefined : watchMachine(ports.machine, ports.shown(element), setView);
  }, [ports, root]);
  // The page's own agent never reads a computer, whatever it was asked: that is not an old one.
  return mode === 'worker' ? { kind: 'missing', why: 'in-page' } : view;
}
