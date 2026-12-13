/**
 * Chrome's local-network permission as the page's agent UI reads it, and whether it means anything
 * here (loopbackAskable). One hook for the pill and the permission-denied dialog, so both read the
 * same answer.
 */
import { useSyncExternalStore } from 'react';
import { useLoopbackAccess } from '@/hooks/use-loopback-access';
import { accessForPage, pageLoopbackDials, type LoopbackAccess, type LoopbackGrantAction } from '@/lib/loopback-permission';
import { loopbackAskable } from '@/lib/connection-states/agent-pill';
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
  const access: LoopbackAccess = accessForPage(pageHost, useLoopbackAccess(navigatorRef.permissions, pageLoopbackDials, onGranted));
  const computer: boolean = detectDeviceProfile(readDeviceSignals(navigatorRef)).kind === 'desktop';
  return { access, askable: loopbackAskable({ computer, mode, recovery }) };
}
