import { useEffect } from 'react';
import { debugLog } from '@/lib/debug-config';
import { browserOpenRecovery, interruptedRecovery, type OpenRecovery } from '@/lib/recovery/interrupted-recovery';

/** A recovery the reload of this page closed: the sign-in opens, and the recovery in it (use-account-recovery.ts). */
export function useInterruptedRecovery(startLogin: () => void): void {
  useEffect((): (() => void) => {
    let live: boolean = true;
    interruptedRecovery(browserOpenRecovery).then(
      (found: OpenRecovery | null): void => { if (live && found !== null) startLogin(); },
      (error: unknown): void => debugLog('Recovery', 'whether a recovery was interrupted could not be read', error),
    );
    return (): void => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as the page opens
}
