import { useCallback, useMemo, useState } from 'react';
import { ApproveFlow, type ApproveState } from '@/lib/device-pairing/approve-flow';
import type { ApprovingAgent } from '@/lib/device-pairing/pairing-agent';
import { useAgentAction, type AgentAction } from '@/hooks/use-agent-action';
import type { JoinProof } from '@/lib/sessions/attach-session';
import type { PairingPorts } from './pairing-ports';

export interface ApproveView {
  state: ApproveState;
  scan: (text: string) => Promise<boolean>;
  answer: (codesMatch: boolean) => void;
  /** The person has signed in on this page: throws in words for the form when they have not. */
  signIn: (proof: JoinProof) => Promise<void>;
  backToDigits: () => void;
  /** An answer is out to the agent: the compare buttons wait, and a second press is not sent. */
  answering: boolean;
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
    (): ApproveFlow => new ApproveFlow({ agent, dropBox: ports.dropBox, ownOrigin: ports.origin, handover, seenDigests: ports.seenDigests, timing: ports.timing, signedInQuietly: () => ports.signInHere.quietly(cid) }, setState),
    [agent, ports, cid, handover],
  );
  const [flow, setFlow] = useState<ApproveFlow>(make);
  const answering: AgentAction = useAgentAction();
  return {
    state,
    scan: (text: string) => flow.scan(text),
    answer: (codesMatch: boolean): void => { void answering.run((): Promise<void> => flow.answer(codesMatch)); },
    signIn: async (proof: JoinProof): Promise<void> => { await ports.signInHere.withProof(cid, proof); flow.signedIn(); },
    backToDigits: (): void => flow.backToDigits(),
    answering: answering.pending,
    restart: (): void => { flow.cancel(); setFlow(make()); setState({ step: 'scanning' }); },
    cancel: () => flow.cancel(),
  };
}
