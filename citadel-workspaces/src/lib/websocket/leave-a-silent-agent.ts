/**
 * The leading tab leaves an installed agent that hangs (mobile-onboarding/installed-agent-silence.ts):
 * its socket is treated as lost, as when the agent quits, and the page goes on from there.
 */
import type { InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { traceConnection } from '../bug-report/connection-trace';
import { eventEmitter } from '../event-emitter';
import { INSTALLED_AGENT_SILENCE, watchForSilence, type SilenceWatch } from '../mobile-onboarding/installed-agent-silence';
import type { LoopbackProbe } from '../mobile-onboarding/transport-choice';
import type { TransportReadiness, TransportReadinessSource } from '../mobile-onboarding/transport-readiness';
import { LEADER_WIRE_EVENT } from './leader-inbound-handler';

export interface SilentAgentDeps {
  readonly readiness: Pick<TransportReadinessSource, 'get' | 'subscribe'>;
  /** Only the leading tab hears the agent; no other counts its silence. */
  leads(): boolean;
  /** The leader's client; null where this tab has none. */
  client(): Pick<WorkspaceClient, 'sendDirectToInternalService'> | null;
  dial(): Promise<LoopbackProbe>;
}

export function leaveASilentAgent(deps: SilentAgentDeps): void {
  let watch: SilenceWatch | null = null;
  eventEmitter.on<InternalServiceResponse>(LEADER_WIRE_EVENT, (): void => watch?.heard());
  const follow = (): void => {
    const now: TransportReadiness = deps.readiness.get();
    const on: boolean = now.kind === 'ready' && now.mode === 'loopback';
    if (on === (watch !== null)) return;
    watch?.stop();
    watch = !on ? null : watchForSilence({
      timing: INSTALLED_AGENT_SILENCE,
      every: (ms: number, tick: () => void): (() => void) => { const id: ReturnType<typeof setInterval> = setInterval((): void => { if (deps.leads()) tick(); }, ms); return (): void => clearInterval(id); },
      ask: (): void => {
        deps.client()?.sendDirectToInternalService({ GetSessions: { request_id: crypto.randomUUID() } })
          .catch((error: unknown): void => console.warn('The Citadel Agent could not be asked whether it is there:', error));
      },
      dial: deps.dial,
      lost: (): void => {
        traceConnection('socket-down', 'agent-silent');
        eventEmitter.emit('websocket-disconnected', { reason: 'agent-silent' });
      },
    });
  };
  deps.readiness.subscribe(follow);
  follow();
}
