import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  readLoopbackAccess, type LoopbackAccess, type LoopbackAccessReading, type LoopbackDialLedger, type LoopbackGrantAction,
} from '@/lib/loopback-permission';
import { ASK_REQUERY_MS, ASK_WAIT_CAP_MS, loopbackAsk, tellLoopbackAsk } from '@/lib/loopback-ask/loopback-ask';

/**
 * The browser's loopback permission for this page, kept current.
 *
 * Read once, then on the permission's `change` event, again whenever the page regains focus or
 * becomes visible, and every ASK_REQUERY_MS while the page waits on Chrome's prompt (for at most
 * ASK_WAIT_CAP_MS, then it stops waiting): Chrome has been seen to grant without firing `change`.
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
  const [reads, setReads] = useState<number>(0);
  const latestOnGranted: React.MutableRefObject<(action: LoopbackGrantAction) => void> = useRef(onGranted);
  latestOnGranted.current = onGranted;
  const last: React.MutableRefObject<LoopbackAccess> = useRef<LoopbackAccess>('unknown');
  const waiting: boolean = useSyncExternalStore(loopbackAsk.subscribe, (): boolean => loopbackAsk.get().phase === 'waiting');

  useEffect(() => {
    let cancelled: boolean = false;
    let watched: PermissionStatus | null = null;
    const take = (next: LoopbackAccess): void => {
      const before: LoopbackAccess = last.current;
      last.current = next;
      setState(next);
      if (next === 'granted' && before !== 'granted') latestOnGranted.current(dials.actionOnGrant());
    };
    const onChange = (): void => { if (watched) take(watched.state); };
    void readLoopbackAccess(permissions).then((reading: LoopbackAccessReading): void => {
      if (cancelled) return;
      // The first read is what the page found, not a change: a grant it already had calls for nothing.
      if (reads === 0) last.current = reading.state;
      take(reading.state);
      watched = reading.status;
      watched?.addEventListener('change', onChange);
    });
    return (): void => {
      cancelled = true;
      watched?.removeEventListener('change', onChange);
    };
  }, [permissions, dials, reads]);

  useEffect(() => {
    const again = (): void => setReads((n: number): number => n + 1);
    const onVisible = (): void => { if (document.visibilityState === 'visible') again(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', onVisible);
    return (): void => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!waiting) return;
    const poll: ReturnType<typeof setInterval> = setInterval((): void => setReads((n: number): number => n + 1), ASK_REQUERY_MS);
    const cap: ReturnType<typeof setTimeout> = setTimeout((): void => tellLoopbackAsk({ kind: 'gave-up' }), ASK_WAIT_CAP_MS);
    return (): void => {
      clearInterval(poll);
      clearTimeout(cap);
    };
  }, [waiting]);

  return state;
}
