/** What the sign-in form knows of a recovery: whether its form is open, the console it reached, and one a reload cut off. */
import { useEffect, useState } from 'react';
import { debugLog } from '@/lib/debug-config';
import { browserOpenRecovery, interruptedRecovery, showRecovery, type OpenRecovery } from '@/lib/recovery/interrupted-recovery';
import type { RecoveredAccount } from './RecoverAccountForm';

export interface AccountRecovery {
  /** The "Recover account" form is open. */
  recovering: boolean;
  /** The recovery a reload closed, which the form is open to go on with; null for a new one. */
  interrupted: OpenRecovery | null;
  /** An interrupted recovery was left for the sign-in form: the agent may hold it still, and then refuses a password. */
  leftOpen: boolean;
  start: () => void;
  cancel: () => void;
  /** A phrase recovery's console session, once the agent has signed it in. */
  recovered: RecoveredAccount | null;
  setRecovered: (recovered: RecoveredAccount | null) => void;
}

const failed = (what: string): ((error: unknown) => void) => (error: unknown): void => debugLog('Recovery', what, error);

/** `resume`: this sign-in is the page's own, so a recovery a reload closed opens in it. */
export function useAccountRecovery(resume: boolean): AccountRecovery {
  const [recovering, setRecovering] = useState<boolean>(false);
  const [interrupted, setInterrupted] = useState<OpenRecovery | null>(null);
  const [recovered, setRecovered] = useState<RecoveredAccount | null>(null);
  const [leftOpen, setLeftOpen] = useState<boolean>(false);

  useEffect((): (() => void) | undefined => {
    if (!resume) return undefined;
    let live: boolean = true;
    interruptedRecovery(browserOpenRecovery).then((found: OpenRecovery | null): void => {
      if (!live || found === null) return;
      setInterrupted(found);
      setRecovering(true);
    }).catch(failed('whether a recovery was interrupted could not be read'));
    return (): void => { live = false; };
  }, [resume]);

  useEffect((): (() => void) | undefined => {
    if (recovered === null) return undefined;
    const shown: Promise<() => void> = showRecovery(browserOpenRecovery, recovered);
    shown.catch(failed('a reload will not offer to go on with this recovery'));
    return (): void => { shown.then((release: () => void): void => release()).catch((): void => undefined); };
  }, [recovered]);

  return {
    recovering, interrupted, recovered, setRecovered, leftOpen,
    start: (): void => setRecovering(true),
    cancel: (): void => {
      browserOpenRecovery.clear().catch(failed('the note of an ended recovery could not be cleared'));
      // Its console signs the session out before it ends; leaving the form does not.
      setLeftOpen(recovered === null && (interrupted !== null || leftOpen));
      setRecovering(false);
      setInterrupted(null);
      setRecovered(null);
    },
  };
}
