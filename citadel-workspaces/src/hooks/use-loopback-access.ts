import { useEffect, useRef, useState } from 'react';
import {
  readLoopbackAccess, type LoopbackAccess, type LoopbackAccessReading, type LoopbackDialLedger, type LoopbackGrantAction,
} from '@/lib/loopback-permission';

/**
 * The browser's loopback permission for this page, kept current.
 *
 * `onGranted` runs once when the permission turns to granted after being anything else, with
 * what `dials` says the grant calls for: a fresh page when a dial waited on the prompt (it stays
 * stuck), otherwise a dial now. The decision is the ledger's, shared with the installed-agent watch.
 */
export function useLoopbackAccess(
  permissions: Permissions | undefined,
  dials: LoopbackDialLedger,
  onGranted: (action: LoopbackGrantAction) => void,
): LoopbackAccess {
  const [state, setState] = useState<LoopbackAccess>('unknown');
  const latestOnGranted: React.MutableRefObject<(action: LoopbackGrantAction) => void> = useRef(onGranted);
  latestOnGranted.current = onGranted;

  useEffect(() => {
    let cancelled: boolean = false;
    let watched: PermissionStatus | null = null;
    const onChange = (): void => {
      if (!watched) return;
      const next: LoopbackAccess = watched.state;
      setState(next);
      if (next === 'granted') latestOnGranted.current(dials.actionOnGrant());
    };
    void readLoopbackAccess(permissions).then((reading: LoopbackAccessReading): void => {
      if (cancelled) return;
      setState(reading.state);
      watched = reading.status;
      watched?.addEventListener('change', onChange);
    });
    return (): void => {
      cancelled = true;
      watched?.removeEventListener('change', onChange);
    };
  }, [permissions, dials]);

  return state;
}
