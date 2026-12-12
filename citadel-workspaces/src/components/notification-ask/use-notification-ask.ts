/**
 * The facts behind the workspace's notifications question (lib/notification-ask/ask-rule.ts), and
 * its two answers. Shown in one window of the browser at a time; answered for all of them.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useOsPermission, type OsPermissionState } from '@/components/notification/use-os-permission';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { agentCapabilities, noticesHeard, supervision } from '@/lib/agent-conversations/capabilities';
import { phoneStep, termsStep, type FirstRunStep } from '@/lib/first-run-steps';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import { ASK_CHANNEL, answerAsk, askRecord, startAskRecord } from '@/lib/notification-ask/answer-store';
import { afterNotNow, type AskRecord } from '@/lib/notification-ask/ask-record';
import { askStep, type AskFacts, type AskStep } from '@/lib/notification-ask/ask-rule';
import type { TurnedOn } from '@/lib/notification-ask/turn-on';
import { heldForTheOs } from '@/lib/notification-service/os-permission';
import { useOneWindow } from '@/lib/one-window';
import { browserPushSupport } from '@/lib/push/browser-support';
import { dbGet, dbPut } from '@/lib/storage-utils';
import type { ValueStore } from '@/lib/value-store';

export interface NotificationAsk {
  readonly step: AskStep;
  /** Call from a click handler only. */
  readonly turnOn: () => Promise<TurnedOn>;
  readonly notNow: () => void;
}

const NOTHING: AskStep = { show: 'nothing' };
const useStore = <T,>(store: ValueStore<T>): T => useSyncExternalStore(store.subscribe, store.get, store.get);

/** Whether an installed agent shows notifications itself; unknown until it has said. */
function useAgentNotices(): AskFacts['agent'] {
  const mode: AgentMode = useStore(agentMode);
  const heard: boolean = useStore(noticesHeard);
  // Cleared with the socket, so a new socket's agent is asked afresh.
  const greeted: boolean = useStore(supervision) !== null;
  const [said, setSaid] = useState<boolean>(false);
  useEffect((): (() => void) | undefined => {
    if (mode !== 'loopback') return undefined;
    let live: boolean = true;
    agentCapabilities().then(
      (): void => { if (live) setSaid(true); },
      (error: unknown): void => console.warn('[notifications] the agent has not said whether it shows notifications, so nothing is asked yet', error),
    );
    return (): void => { live = false; setSaid(false); };
  }, [mode, greeted]);
  if (mode === 'worker') return 'silent';
  if (mode === 'undecided' || !said) return 'unknown';
  return heard ? 'notifies' : 'silent';
}

export function useNotificationAsk(): NotificationAsk {
  const { state } = useWorkspace();
  const terms: FirstRunStep = useStore(termsStep);
  const phone: FirstRunStep = useStore(phoneStep);
  const record: AskRecord | null = useStore(askRecord);
  const held: boolean = useStore(heldForTheOs);
  const agent: AskFacts['agent'] = useAgentNotices();
  const { permission, ask }: OsPermissionState = useOsPermission();
  const [onPhone] = useState<boolean>((): boolean => detectDeviceProfile(readDeviceSignals(navigator)).kind === 'mobile');
  // Refused at the browser's prompt just now: the answer is kept, and how to undo it stays up until it is closed.
  const [refused, setRefused] = useState<boolean>(false);

  useEffect((): (() => void) => startAskRecord({
    get: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key),
    put: (key: string, value: unknown): Promise<void> => dbPut('keyValue', key, value),
    channel: typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(ASK_CHANNEL),
    now: Date.now,
  }), []);

  const ready: boolean = state.workspace !== undefined && state.workspace !== null && state.currentUser !== undefined
    && terms === 'clear' && (!onPhone || phone === 'clear');
  const due: AskStep = askStep({ ready, permission, support: browserPushSupport().kind, agent, record, held, now: Date.now() });
  const step: AskStep = refused && permission === 'denied' ? { show: 'blocked', size: 'full' } : due;
  const here: boolean = useOneWindow('citadel-notification-ask', step.show !== 'nothing');

  const turnOn: () => Promise<TurnedOn> = useCallback(async (): Promise<TurnedOn> => {
    const turned: TurnedOn = await ask();
    setRefused(turned.permission === 'denied');
    return turned;
  }, [ask]);
  const notNow: () => void = useCallback((): void => {
    if (refused) setRefused(false);
    else answerAsk(afterNotNow);
  }, [refused]);
  return { step: here ? step : NOTHING, turnOn, notNow };
}
