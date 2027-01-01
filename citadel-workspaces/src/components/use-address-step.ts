/** The address step's Next: asks whether there is a workspace there, and goes on, or says what is wrong beside the field. */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { browserAsksIfMissing, noWorkspaceAt } from '@/lib/admission/missing-workspace';

export interface AddressStep {
  readonly problem: string | null;
  readonly asking: boolean;
  readonly go: (address: string, password: string) => Promise<void>;
  /** The address changed: what was said about the last one no longer holds. */
  readonly edited: () => void;
}

export function useAddressStep(onNext: (address: string, password: string) => void): AddressStep {
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<boolean>(false);
  /** Counts the questions: one left behind by an edit, or by closing the step, leads nowhere. */
  const asked: MutableRefObject<number> = useRef<number>(0);
  const forget = (): void => { asked.current += 1; };
  useEffect((): (() => void) => forget, []);

  return {
    problem, asking,
    edited: (): void => { forget(); setProblem(null); setAsking(false); },
    go: async (address: string, password: string): Promise<void> => {
      const ask: (() => Promise<boolean>) | null = browserAsksIfMissing(address);
      if (ask === null) { onNext(address, password); return; }
      forget();
      const mine: number = asked.current;
      setProblem(null);
      setAsking(true);
      const missing: boolean = await ask();
      if (mine !== asked.current) return;
      setAsking(false);
      if (missing) setProblem(noWorkspaceAt(address));
      else onNext(address, password);
    },
  };
}
