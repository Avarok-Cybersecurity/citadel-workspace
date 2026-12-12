/**
 * Whether this account hid the setup list, and the way to hide it. `hidden` is null until the
 * account is known and its record has been read: a list drawn first and then taken away is worse
 * than one drawn a moment later. Hiding shows at once and is kept; if the browser did not keep it,
 * that is said in the console and the list is back on the next visit.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SetupAccount, SetupListChoice } from '@/lib/home/setup-hidden';

export interface SetupHidden {
  readonly hidden: boolean | null;
  readonly hide: () => void;
}

export function useSetupHidden(choice: SetupListChoice, tenant: string | undefined, cid: bigint | undefined): SetupHidden {
  const account: SetupAccount | null = useMemo(
    (): SetupAccount | null => (tenant !== undefined && tenant !== '' && cid !== undefined ? { tenant, cid } : null), [tenant, cid]);
  const [hidden, setHidden] = useState<boolean | null>(null);
  useEffect((): (() => void) => {
    let live: boolean = true;
    setHidden(null);
    if (account !== null) {
      choice.isHidden(account).then(
        (is: boolean): void => { if (live) setHidden(is); },
        // An unreadable record is not a choice to hide; the list is drawn, and the reason is on record.
        (error: unknown): void => { console.error('[home] whether the setup list is hidden could not be read', error); if (live) setHidden(false); },
      );
    }
    return (): void => { live = false; };
  }, [choice, account]);
  const hide: () => void = useCallback((): void => {
    if (account === null) return;
    setHidden(true);
    choice.hide(account).catch((error: unknown): void => console.error('[home] hiding the setup list was not kept', error));
  }, [choice, account]);
  return { hidden, hide };
}
