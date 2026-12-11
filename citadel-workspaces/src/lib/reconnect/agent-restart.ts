/**
 * The first moments after this page loses an agent it was connected to.
 *
 * An in-page agent that died is replaced, with its sessions back, in about a second; an installed
 * one restarting takes little longer. Saying at once that the agent cannot be reached was wrong by
 * the time it was read, and the dialog that said so took the keyboard: what the person was typing
 * went to it and was lost. So a loss is "Reconnecting…" for `AGENT_RESTART_GRACE_MS`, and only one
 * that lasts longer is reported as before.
 *
 * A first connection that fails is not a restart: nothing was there to come back.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { WindowTimer } from '@/lib/page-timer';

export const AGENT_RESTART_GRACE_MS: number = 3_000;
export const AGENT_RESTARTING_MESSAGE: string = 'Reconnecting…';

/** True during those moments. */
export const agentRestarting: ValueStore<boolean> = createValueStore<boolean>('agent-restarting', false);

export interface AgentRestartDeps {
  on: (event: string, handler: (payload: unknown) => void) => void;
  after: WindowTimer;
  show: (restarting: boolean) => void;
}

export function installAgentRestartNotice(deps: AgentRestartDeps): void {
  let connected: boolean = false;
  let cancel: () => void = (): void => undefined;

  const lost = (): void => {
    if (!connected) return;
    connected = false;
    deps.show(true);
    cancel = deps.after((): void => deps.show(false), AGENT_RESTART_GRACE_MS);
  };
  const up = (): void => {
    connected = true;
    cancel();
    deps.show(false);
  };

  deps.on('on-ws-connection-success', up);
  // Whichever is heard first: the dialog opens on 'connection-failure', the leader's other tabs
  // hear 'agent-socket-state' alone.
  deps.on('connection-failure', lost);
  deps.on('websocket-disconnected', lost);
  deps.on('agent-socket-state', (payload: unknown): void => {
    if ((payload as { up: boolean }).up) up(); else lost();
  });
}
