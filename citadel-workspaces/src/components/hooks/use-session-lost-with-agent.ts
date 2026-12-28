import { useEffect } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { connectionManager } from '@/lib/connection';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { watchForSessionLostWithAgent } from '@/lib/connection/sessions-lost-with-agent';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { SESSION_CLAIMED, type ClaimedEvent } from '@/lib/multi-instance/claim-relay';
import { KEPT_SESSION_RETRY } from '@/lib/sessions/expected-session';
import { keptSessionsComingBack, keptSessionsReturned } from '@/lib/mobile-onboarding/hand-kept-sessions-back';
import type { StoredSession } from '@/types/session-types';
import type { ToastHandle, ToastOptions } from '@/hooks/use-toast';
import type { AgentSocketState } from '@/lib/multi-instance/agent-socket-state';
import routePaths from '@/app-route-paths.json';

/** Long enough for an automatic sign-in with saved credentials to land first. */
const SESSION_LOST_GRACE_MS: number = 5000;

/**
 * Tell the user when the agent came back without their session, and offer the
 * way forward: signing in again. See sessions-lost-with-agent.ts.
 */
export function useSessionLostWithAgent(toast: (options: ToastOptions) => ToastHandle): void {
  useEffect(() => {
    let said: ToastHandle | null = null;
    return watchForSessionLostWithAgent({
      onAgentSocket: (handler) => eventEmitter.on<AgentSocketState>('agent-socket-state', handler),
      onSessionRefused: (handler) => eventEmitter.on<bigint>('agent:session-refused', handler),
      onSessionHere: (handler) => eventEmitter.on<ClaimedEvent>(SESSION_CLAIMED, ({ cid }): void => handler(cid)),
      currentCid: getCurrentCid,
      activeSessions: () => {
        connectionManager.invalidateSessionCache();
        return connectionManager.getActiveSessionsResult();
      },
      wait: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
      comesBack: () => agentMode.get() === 'worker' || keptSessionsComingBack(),
      comeBackRetry: KEPT_SESSION_RETRY,
      keptSessionsReturned,
      onFirstScreen: (): boolean => window.location.pathname === routePaths.landing,
      returnWithOwnKey: async (cid: bigint): Promise<void> => {
        const account: StoredSession | undefined = connectionManager.getStoredSessionsArray().find((s: StoredSession) => s.cid === cid);
        if (account?.signsInWithDeviceKey !== true) return;
        await (await import('@/lib/device-pairing/return-with-own-key')).returnWithOwnKey({ username: account.username, server: account.serverAddress });
      },
      notifySessionLost: () => {
        said = toast({
          id: 'session-lost-with-agent',
          title: 'Signed out',
          description: 'The Citadel agent on this machine no longer has your session. Sign in again to continue.',
          variant: 'destructive',
          duration: Infinity,
          // A full load, not a route change: every service in this tab still
          // holds state for the session that no longer exists.
          action: { label: 'Sign in', onClick: () => { window.location.assign('/'); } },
        });
      },
      sessionIsBack: (): void => { said?.dismiss(); said = null; },
    }, SESSION_LOST_GRACE_MS);
  }, [toast]);
}
