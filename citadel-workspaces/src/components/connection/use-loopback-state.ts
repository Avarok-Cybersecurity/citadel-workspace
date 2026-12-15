/**
 * Chrome's local-network permission as the page's agent UI reads it, and whether it means anything
 * here (loopbackAskable). One hook for the pill and the permission-denied dialog, so both read the
 * same answer.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useLoopbackAccess } from '@/hooks/use-loopback-access';
import { accessForPage, pageLoopbackDials, type LoopbackAccess, type LoopbackGrantAction } from '@/lib/loopback-permission';
import { loopbackAskable } from '@/lib/connection-states/agent-pill';
import { ASK_GRANTED_HOLD_MS, effectiveAccess, loopbackAsk, tellLoopbackAsk, type LoopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';

export interface LoopbackState {
  readonly access: LoopbackAccess;
  readonly askable: boolean;
}

/**
 * `navigatorRef`: the browser's navigator (the app passes `navigator`). `pageHost`: the page's host
 * (the app passes `location.host`; accessForPage). `onGranted`: what a grant
 * calls for (loopback-permission.ts) -- only one caller should act on it, the pill.
 */
export function useLoopbackState(navigatorRef: Navigator, pageHost: string, onGranted: (action: LoopbackGrantAction) => void): LoopbackState {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  const recovery: RecoveryState = useSyncExternalStore(installedAgentRecovery.subscribe, installedAgentRecovery.get);
  const read: LoopbackAccess = accessForPage(pageHost, useLoopbackAccess(navigatorRef.permissions, pageLoopbackDials, onGranted));
  const ask: LoopbackAsk = useSyncExternalStore(loopbackAsk.subscribe, loopbackAsk.get);
  // 'unknown' is only "not read yet" here: telling it would undo the reading taken before the first render (first-read.ts).
  useEffect((): void => { if (read !== 'unknown') tellLoopbackAsk({ kind: 'read', access: read }); }, [read]);
  // "Access allowed" for a moment, then the action folds away (lib/loopback-ask/loopback-ask.ts).
  const shownGranted: boolean = ask.phase === 'granted' && !ask.folded;
  useEffect(() => {
    if (!shownGranted) return;
    const fold: ReturnType<typeof setTimeout> = setTimeout((): void => tellLoopbackAsk({ kind: 'fold' }), ASK_GRANTED_HOLD_MS);
    return (): void => clearTimeout(fold);
  }, [shownGranted]);
  const computer: boolean = detectDeviceProfile(readDeviceSignals(navigatorRef)).kind === 'desktop';
  return { access: effectiveAccess(ask, read), askable: loopbackAskable({ computer, mode, recovery }) };
}
