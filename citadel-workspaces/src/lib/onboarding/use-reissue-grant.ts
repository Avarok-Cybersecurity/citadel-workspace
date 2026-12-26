import { useCallback, useEffect, useState } from 'react';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { debugLog } from '@/lib/debug-config';
import { recallGrant, type ReissueGrant } from './claim-reissue';

/** This browser's grant for `workspaceHost`: undefined while it is read, null for none. `drop` forgets it here. */
export function useReissueGrant(workspaceHost: string): { readonly grant: ReissueGrant | null | undefined; readonly drop: () => void } {
  const [grant, setGrant] = useState<ReissueGrant | null | undefined>(undefined);

  useEffect(() => {
    let current: boolean = true;
    recallGrant(browserSealedSecrets, workspaceHost, Math.floor(Date.now() / 1000)).then(
      (found: ReissueGrant | null) => { if (current) setGrant(found); },
      (error: unknown) => {
        debugLog('useReissueGrant', 'could not read the re-issue grant:', error);
        if (current) setGrant(null);
      },
    );
    return (): void => { current = false; };
  }, [workspaceHost]);

  return { grant, drop: useCallback((): void => setGrant(null), []) };
}
