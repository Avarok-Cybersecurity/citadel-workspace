import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { CurrentTerms, MyConsent } from 'citadel-workspace-client-ts';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { telemetryApi } from '@/lib/telemetry/telemetry-api';
import { onServerConsent } from '@/lib/telemetry/consent-feed';
import { signupConsentSettled } from '@/lib/telemetry/signup-consent-pending';
import { debugLog } from '@/lib/debug-config';
import { describeFailure } from '@/lib/failure-message';
import { termsStep } from '@/lib/first-run-steps';

export interface TermsGate {
  /** The terms to accept, or null when nothing is owed. */
  owed: CurrentTerms | null;
  accept: () => Promise<void>;
  /** Why the last acceptance failed. */
  problem: string | null;
  accepting: boolean;
}

/**
 * Asks the server once per signed-in member whether they have accepted the CURRENT terms (the
 * platform's, and the workspace's if it has any). Owed terms are returned; nothing is assumed
 * when the question cannot be answered, which is logged -- an older server has no such question.
 */
export function useTermsGate(): TermsGate {
  const { state } = useWorkspace();
  const member: string | undefined = state.currentUser?.id;
  const workspace: string | undefined = state.workspace?.id;
  const [owed, setOwed] = useState<CurrentTerms | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<boolean>(false);
  const fetching: MutableRefObject<boolean> = useRef<boolean>(false);

  useEffect((): (() => void) | void => {
    if (member === undefined || workspace === undefined) return;
    let current: boolean = true;
    const settle = async (consent: MyConsent): Promise<void> => {
      if (consent.terms_current) { setOwed(null); termsStep.set('clear'); return; }
      if (fetching.current) return;
      fetching.current = true;
      try {
        const terms: CurrentTerms = await telemetryApi.getTerms();
        if (current) { setOwed(terms); termsStep.set('showing'); }
      } finally { fetching.current = false; }
    };
    // A question nobody answers puts nothing up, so whatever waits for the gate goes ahead.
    const report = (error: unknown): void => {
      debugLog('TermsGate', 'Could not check the terms:', describeFailure(error, 'unknown'));
      if (current && termsStep.get() === 'checking') termsStep.set('clear');
    };
    const ask = async (): Promise<void> => {
      await signupConsentSettled();
      const consent: MyConsent = await telemetryApi.getMyConsent();
      if (current) await settle(consent);
    };
    ask().catch(report);
    // The agent's own GetMyConsent answer, and this gate's, arrive here too: follow the server.
    const unfollow: () => void = onServerConsent((consent: MyConsent): void => {
      signupConsentSettled().then((): unknown => (current ? settle(consent) : undefined)).catch(report);
    });
    return (): void => { current = false; unfollow(); };
  }, [member, workspace]);

  const accept = async (): Promise<void> => {
    if (owed === null) return;
    setAccepting(true);
    setProblem(null);
    try {
      await telemetryApi.acceptTerms(owed.platform.version, owed.workspace?.version ?? null);
      setOwed(null);
      termsStep.set('clear');
    } catch (error: unknown) {
      setProblem(describeFailure(error, 'The terms could not be accepted.'));
    } finally {
      setAccepting(false);
    }
  };

  return { owed, accept, problem, accepting };
}
