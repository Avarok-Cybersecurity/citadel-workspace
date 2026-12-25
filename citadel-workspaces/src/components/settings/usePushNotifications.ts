/**
 * The state behind the push notifications control: checked when it mounts, turned on or off
 * only from the person's click (subscribe.ts does the work). A failure remembers which step
 * failed, so its Try again (surfaces/push.ts) repeats that step and nothing else.
 */
import { useCallback, useEffect, useState } from 'react';
import { checkPush, disablePush, enablePush, registerDevice, type EnableOutcome, type PushDeviceIO, type PushState } from '@/lib/push/subscribe';
import type { JoinProof } from '@/lib/sessions/attach-session';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import type { ServerPushKey } from '@/lib/push/server-answers';

/** What failed: reading this device's state, or turning push on or off. */
export type PushStep = 'check' | 'on' | 'off';

export type PushView =
  | { status: 'no-session' }
  | { status: 'checking' }
  | Exclude<PushState, { status: 'waits-for-sign-in' }>
  /** `asking`: the sign-in is asked for now; otherwise it finishes at the next one. */
  | { status: 'waits-for-sign-in'; pushKey: ServerPushKey; asking: boolean }
  | { status: 'busy'; pushKey: ServerPushKey }
  | { status: 'error'; message: string; failed: PushStep; pushKey: ServerPushKey | null };

export interface PushControls {
  view: PushView;
  turnOn: () => void;
  turnOff: () => void;
  ask: (now: boolean) => void;
  /** Signs in here and finishes; throws in words for the form when the sign-in was refused. */
  finish: (proof: JoinProof) => Promise<void>;
  /** Repeats the step that failed. */
  retry: () => Promise<void>;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function usePushNotifications(cid: bigint | null, io: PushDeviceIO, signInHere: SignInHere): PushControls {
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
      (state: PushState): void => { if (live) setView(state.status === 'waits-for-sign-in' ? { ...state, asking: false } : state); },
      (error: unknown): void => { if (live) setView({ status: 'error', message: messageOf(error), failed: 'check', pushKey: null }); },
    );
    return (): void => { live = false; };
  }, [cid, io, checks]);

  const key: ServerPushKey | null = 'pushKey' in view ? view.pushKey : null;

  // Called straight from the click: enablePush asks for permission before awaiting anything.
  const on: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (cid === null || key === null) return;
    setView({ status: 'busy', pushKey: key });
    try {
      const outcome: EnableOutcome = await enablePush(cid, key, io);
      if (outcome.status === 'waits-for-sign-in') setView({ ...outcome, asking: true });
      else if (outcome.status === 'on' || outcome.status === 'unavailable') setView(outcome);
      else setView(outcome.permission === 'denied' ? { status: 'blocked', support: { kind: 'denied' } } : { status: 'off', pushKey: key });
    } catch (error: unknown) {
      setView({ status: 'error', message: messageOf(error), failed: 'on', pushKey: key });
    }
  }, [cid, key, io]);

  const off: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (cid === null || key === null) return;
    setView({ status: 'busy', pushKey: key });
    try {
      await disablePush(cid, io);
      setView({ status: 'off', pushKey: key });
    } catch (error: unknown) {
      setView({ status: 'error', message: messageOf(error), failed: 'off', pushKey: key });
    }
  }, [cid, key, io]);

  const finish: (proof: JoinProof) => Promise<void> = useCallback(async (proof: JoinProof): Promise<void> => {
    if (cid === null || key === null) return;
    await signInHere.withProof(cid, proof);
    try {
      const outcome: EnableOutcome = await registerDevice(cid, key, io);
      setView(outcome.status === 'on' || outcome.status === 'unavailable' ? outcome : { status: 'waits-for-sign-in', pushKey: key, asking: false });
    } catch (error: unknown) {
      setView({ status: 'error', message: messageOf(error), failed: 'on', pushKey: key });
    }
  }, [cid, key, io, signInHere]);

  const ask: (now: boolean) => void = useCallback((now: boolean): void => {
    setView((v: PushView): PushView => (v.status === 'waits-for-sign-in' ? { ...v, asking: now } : v));
  }, []);

  const failed: PushStep | null = view.status === 'error' ? view.failed : null;
  const retry: () => Promise<void> = useCallback(async (): Promise<void> => {
    if (failed === 'on') await on();
    else if (failed === 'off') await off();
    else setChecks((n: number): number => n + 1);
  }, [failed, on, off]);

  return { view, turnOn: (): void => { void on(); }, turnOff: (): void => { void off(); }, ask, finish, retry };
}
