/**
 * Opening the member's Citadel identity from an app's place: what the agent holds, unlocking it,
 * or making one. The requests are the sign-in page's (sign-in-with-citadel/agent-socket.ts), so
 * the password goes to the agent and nowhere else. While the place waits, the agent is asked again
 * now and then, so an unlock in any other window of this account opens the app here as well.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { IdentityGate, IdentityGateState } from '@/lib/citadel-apps/runtime/identity-gate';
import type { AgentAnswer, IdentityPort } from '@/lib/sign-in-with-citadel/ports';
import { phraseChecks, phraseMatches } from '@/lib/sign-in-with-citadel/phrase-check';

const STATUS_MS: number = 3000;
/** How often a waiting place asks whether the identity was unlocked elsewhere. */
export const ELSEWHERE_MS: number = 4000;

export type UnlockStep =
  | { readonly kind: 'looking' }
  | { readonly kind: 'unlock'; readonly error: string | null }
  | { readonly kind: 'none' }
  | { readonly kind: 'create'; readonly error: string | null }
  | { readonly kind: 'phrase'; readonly phrase: readonly string[]; readonly checks: readonly number[]; readonly error: string | null };

export interface IdentityUnlock {
  readonly step: UnlockStep;
  readonly busy: boolean;
  readonly unlock: (password: string) => void;
  readonly startCreating: () => void;
  readonly stopCreating: () => void;
  readonly create: (password: string) => void;
  readonly confirmPhrase: (answers: string[]) => void;
}

const holdsNone = (a: AgentAnswer | null): boolean =>
  a !== null && a.ok && typeof a.outcome === 'object' && 'Status' in a.outcome && a.outcome.Status.state === 'None';

const phraseOf = (a: AgentAnswer): string[] | null =>
  a.ok && typeof a.outcome === 'object' && 'Exported' in a.outcome ? a.outcome.Exported.phrase : null;

export function useIdentityUnlock(gate: IdentityGate, agent: IdentityPort, randomIndex: (bound: number) => number): IdentityUnlock {
  const [step, setStep] = useState<UnlockStep>({ kind: 'looking' });
  const [working, setWorking] = useState<boolean>(false);
  const [connecting, setConnecting] = useState<boolean>(false);
  const at: IdentityGateState = useSyncExternalStore(gate.subscribe, gate.snapshot);
  const live: React.MutableRefObject<boolean> = useRef<boolean>(true);
  useEffect(() => {
    live.current = true;
    return (): void => { live.current = false; };
  }, []);

  useEffect(() => {
    let current: boolean = true;
    void agent.status(STATUS_MS).catch((): null => null).then((a: AgentAnswer | null): void => {
      if (current) setStep(holdsNone(a) ? { kind: 'none' } : { kind: 'unlock', error: null });
    });
    return (): void => { current = false; };
  }, [agent]);

  // The agent was asked again after an unlock here and still says locked: the form is the person's again.
  useEffect(() => { if (at === 'locked') setConnecting(false); }, [at]);

  // Not while an identity is being made here: its recovery phrase must stay on screen until it is written down.
  const waits: boolean = (step.kind === 'unlock' || step.kind === 'none') && !working;
  useEffect(() => {
    if (!waits) return undefined;
    const ask = (): void => { if (document.visibilityState === 'visible' && gate.snapshot() === 'locked') gate.again(); };
    const timer: ReturnType<typeof setInterval> = setInterval(ask, ELSEWHERE_MS);
    return (): void => clearInterval(timer);
  }, [waits, gate]);

  /** One agent call; null when it did not answer, which the form then says. */
  const run = async (call: () => Promise<AgentAnswer>): Promise<AgentAnswer | null> => {
    setWorking(true);
    const answer: AgentAnswer | null = await call().catch((): null => null);
    if (!live.current) return null;
    setWorking(false);
    return answer;
  };
  const connect: () => void = useCallback((): void => {
    setConnecting(true);
    gate.again();
  }, [gate]);

  const unlock = (password: string): void => {
    void run(() => agent.unlock(password, gate.account())).then((a: AgentAnswer | null): void => {
      if (!live.current) return;
      if (a?.ok === true) {
        setStep({ kind: 'unlock', error: null });
        connect();
      } else if (a?.reason === 'no_identity') setStep({ kind: 'none' });
      else setStep({ kind: 'unlock', error: a === null ? 'agent_lost' : a.reason });
    });
  };
  const create = (password: string): void => {
    void run(async (): Promise<AgentAnswer> => {
      const made: AgentAnswer = await agent.create(password);
      if (!made.ok) return made;
      // Making it says nothing about whose it is; the same password, for this account, does.
      const named: AgentAnswer = await agent.unlock(password, gate.account());
      return named.ok ? agent.exportPhrase(password) : named;
    }).then((a: AgentAnswer | null): void => {
      if (!live.current) return;
      const phrase: string[] | null = a === null ? null : phraseOf(a);
      if (phrase !== null) setStep({ kind: 'phrase', phrase, checks: phraseChecks(phrase.length, randomIndex), error: null });
      else if (a !== null && !a.ok && a.reason === 'already_exists') setStep({ kind: 'unlock', error: null });
      else setStep({ kind: 'create', error: a === null ? 'agent_lost' : a.ok ? 'unexpected_answer' : a.reason });
    });
  };
  const confirmPhrase = (answers: string[]): void => {
    if (step.kind !== 'phrase') return;
    if (!phraseMatches(step.phrase, step.checks, answers)) {
      setStep({ ...step, error: 'Those words do not match your recovery phrase. Check what you wrote down.' });
      return;
    }
    setStep({ kind: 'unlock', error: null });
    connect();
  };
  return {
    step, busy: working || connecting, unlock, create, confirmPhrase,
    startCreating: (): void => setStep({ kind: 'create', error: null }),
    stopCreating: (): void => setStep({ kind: 'none' }),
  };
}
