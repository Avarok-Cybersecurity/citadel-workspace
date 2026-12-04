/**
 * The state behind the push notifications control: checked when it mounts, turned on or off
 * only from the person's click (subscribe.ts does the work). A failure remembers which step
 * failed, so its Try again (surfaces/push.ts) repeats that step and nothing else.
 */
import { useCallback, useEffect, useState } from 'react';
import { checkPush, disablePush, enablePush, type EnableOutcome, type PushDeviceIO, type PushState } from '@/lib/push/subscribe';

/** What failed: reading this device's state, or turning push on or off. */
export type PushStep = 'check' | 'on' | 'off';

export type PushView =
  | { status: 'no-session' }
  | { status: 'checking' }
  | PushState
  | { status: 'busy'; applicationServerKey: string }
  | { status: 'error'; message: string; failed: PushStep; applicationServerKey: string | null };

export interface PushControls {
  view: PushView;
  turnOn: () => void;
  turnOff: () => void;
  /** Repeats the step that failed. */
  retry: () => Promise<void>;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function usePushNotifications(cid: bigint | null, io: PushDeviceIO): PushControls {
  const [view, setView] = useState<PushView>(cid === null ? { status: 'no-session' } : { status: 'checking' });
  const [checks, setChecks] = useState<number>(0);

  useEffect(() => {
    if (cid === null) {
      setView({ status: 'no-session' });
      return undefined;
    }
    let live: boolean = true;
    setView({ status: 'checking' });
    checkPush(cid, io).then(
      (state: PushState): void => { if (live) setView(state); },
      (error: unknown): void => { if (live) setView({ status: 'error', message: messageOf(error), failed: 'check', applicationServerKey: null }); },
    );
    return (): void => { live = false; };
  }, [cid, io, checks]);

  const key: string | null = 'applicationServerKey' in view ? view.applicationServerKey : null;

  // Called straight from the click: enablePush asks for permission before awaiting anything.
  const on: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (cid === null || key === null) return;
    setView({ status: 'busy', applicationServerKey: key });
    try {
      const outcome: EnableOutcome = await enablePush(cid, key, io);
      if (outcome.status === 'on' || outcome.status === 'unavailable') setView(outcome);
      else setView(outcome.permission === 'denied' ? { status: 'blocked', support: { kind: 'denied' } } : { status: 'off', applicationServerKey: key });
    } catch (error: unknown) {
      setView({ status: 'error', message: messageOf(error), failed: 'on', applicationServerKey: key });
    }
  }, [cid, key, io]);

  const off: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (cid === null || key === null) return;
    setView({ status: 'busy', applicationServerKey: key });
    try {
      await disablePush(cid, io);
      setView({ status: 'off', applicationServerKey: key });
    } catch (error: unknown) {
      setView({ status: 'error', message: messageOf(error), failed: 'off', applicationServerKey: key });
    }
  }, [cid, key, io]);

  const failed: PushStep | null = view.status === 'error' ? view.failed : null;
  const retry: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (failed === 'on') await on();
    else if (failed === 'off') await off();
    else setChecks((n: number): number => n + 1);
  }, [failed, on, off]);

  return { view, turnOn: (): void => { void on(); }, turnOff: (): void => { void off(); }, retry };
}
