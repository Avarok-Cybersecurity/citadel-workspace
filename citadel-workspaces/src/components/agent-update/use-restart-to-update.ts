/**
 * The window's one agent restart (lib/agent-update/restart-controller.ts) for a component to
 * read, and the live clock, agent and socket it runs over. A restart is started by the update's
 * one press (lib/update/start-update.ts), never from here.
 */
import { useSyncExternalStore } from 'react';
import { askUpdater } from '@/lib/agent-update/requests';
import { eventEmitter } from '@/lib/event-emitter';
import { updaterSettings, type UpdaterSettings } from '@/lib/agent-update/update-state';
import { restartPhase, type AgentNow, type RestartPorts } from '@/lib/agent-update/restart-controller';
import type { RestartPhase } from '@/lib/agent-update/restart-flow';

export type { RestartPhase };

export interface RestartControl {
  phase: RestartPhase;
}

function agentNow(): AgentNow {
  const settings: UpdaterSettings | null = updaterSettings.get();
  return { current: settings !== null && settings.current !== '' ? settings.current : null, lastError: settings?.lastError ?? null };
}

/** The live clock, agent and socket; also the idle install's (use-idle-install.ts), so either restart is known. */
export const LIVE_RESTART_PORTS: RestartPorts = {
  now: (): number => Date.now(),
  after: (ms: number, run: () => void): (() => void) => {
    const timer: ReturnType<typeof setTimeout> = setTimeout(run, ms);
    return (): void => clearTimeout(timer);
  },
  ask: (variant: 'UpdateApply' | 'UpdateGetStatus') => askUpdater(variant),
  onReconnect: (run: () => void): (() => void) => eventEmitter.on('on-ws-connection-success', run),
  watchAgent: (run: (now: AgentNow) => void): (() => void) => updaterSettings.subscribe((): void => run(agentNow())),
  agentNow,
};

export function useRestartToUpdate(): RestartControl {
  return { phase: useSyncExternalStore(restartPhase.subscribe, restartPhase.get) };
}
