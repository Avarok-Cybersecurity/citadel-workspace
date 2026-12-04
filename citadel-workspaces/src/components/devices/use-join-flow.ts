import { useCallback, useEffect, useRef, useState } from 'react';
import { JoinFlow, type JoinState } from '@/lib/device-pairing/join-flow';
import type { Joined } from '@/lib/device-pairing/pairing-agent';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import type { PairingPorts } from './pairing-ports';

export interface JoinView {
  state: JoinState | null;
  start: (label: string) => void;
  answer: (codesMatch: boolean) => void;
  reset: () => void;
}

/** One pairing at a time on the new device; leaving the screen cancels it. */
export function useJoinFlow(ports: PairingPorts, securitySettings: SessionSecuritySettings, onJoined: (joined: Joined) => void): JoinView {
  const [state, setState] = useState<JoinState | null>(null);
  const flow: React.MutableRefObject<JoinFlow | null> = useRef<JoinFlow | null>(null);
  const joined: React.MutableRefObject<(joined: Joined) => void> = useRef(onJoined);
  joined.current = onJoined;
  useEffect(() => (): void => flow.current?.cancel(), []);
  const reset: () => void = useCallback((): void => { flow.current?.cancel(); flow.current = null; setState(null); }, []);
  const start: (label: string) => void = useCallback((label: string): void => {
    flow.current?.cancel();
    const next: JoinFlow = new JoinFlow({ agent: ports.joiningAgent(securitySettings), dropBox: ports.dropBox, timing: ports.timing }, (s: JoinState) => {
      if (flow.current !== next) return;
      setState(s);
      if (s.step === 'joined') joined.current(s.joined);
    });
    flow.current = next;
    setState(next.state);
    void next.start(label, ports.origin);
  }, [ports, securitySettings]);
  return { state, start, answer: (m: boolean): void => { void flow.current?.answer(m); }, reset };
}
