import { useCallback, useMemo, useState } from 'react';
import { ApproveFlow, type ApproveState } from '@/lib/device-pairing/approve-flow';
import type { ApprovingAgent } from '@/lib/device-pairing/pairing-agent';
import type { PairingPorts } from './pairing-ports';

export interface ApproveView {
  state: ApproveState;
  scan: (text: string) => Promise<boolean>;
  answer: (codesMatch: boolean) => void;
  restart: () => void;
  cancel: () => void;
}

/**
 * One approval at a time; `restart` begins a fresh one (a code already scanned stays refused). The
 * agent stays inside the flow: a handover finishes only on the new primary's proof, never a tap.
 */
export function useApproveFlow(ports: PairingPorts, cid: bigint, handover: boolean): ApproveView {
  const agent: ApprovingAgent = useMemo(() => ports.approvingAgent(cid), [ports, cid]);
  const [state, setState] = useState<ApproveState>({ step: 'scanning' });
  const make: () => ApproveFlow = useCallback(
    (): ApproveFlow => new ApproveFlow({ agent, dropBox: ports.dropBox, ownOrigin: ports.origin, handover, seenDigests: ports.seenDigests, timing: ports.timing }, setState),
    [agent, ports, handover],
  );
  const [flow, setFlow] = useState<ApproveFlow>(make);
  return {
    state,
    scan: (text: string) => flow.scan(text),
    answer: (codesMatch: boolean): void => { void flow.answer(codesMatch); },
    restart: (): void => { flow.cancel(); setFlow(make()); setState({ step: 'scanning' }); },
    cancel: () => flow.cancel(),
  };
}
