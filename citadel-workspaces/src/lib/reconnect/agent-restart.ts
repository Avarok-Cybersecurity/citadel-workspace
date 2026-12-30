/**
 * The first moments after this page loses an agent it was connected to, and the escalation after
 * them (owner-approved redesign, 2026-12-13).
 *
 * An in-page agent that died is replaced, with its sessions back, in about a second; an installed
 * one restarting takes little longer, and one installing an update longer still. Saying at once
 * that the agent cannot be reached was wrong by the time it was read, and the dialog that said so
 * took the keyboard: what the person was typing went to it and was lost. So a loss is:
 *
 * - nothing for `AGENT_PILL_DELAY_MS`, so a blip never flickers;
 * - then a small pill, "Reconnecting…" (or "Updating Citadel Agent…" while a "Restart to update"
 *   is under way), until `AGENT_GRACE_MS` (`AGENT_UPDATE_GRACE_MS` for an update);
 * - then `escalated`: the connection dialog's turn.
 *
 * When the agent answers after anything was shown, "Connected" shows for `AGENT_CONNECTED_PILL_MS`.
 *
 * A first connection that fails is not a restart: nothing was there to come back, so it escalates
 * at once (the dialog opens on it, as before), and its recovery is announced the same way.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { WindowTimer } from '@/lib/page-timer';
import { AGENT_GRACE_MS } from './agent-grace';
import { RESTART_DEADLINE_MS } from '@/lib/agent-update/restart-flow';

export const AGENT_PILL_DELAY_MS: number = 1_000;
/**
 * As long as the restart itself may take (restart-flow.ts): the dialog's turn comes when the restart
 * is given up on, not before. It was 90 s against a 120 s restart, so a slow install, still on its
 * way, read as an agent that could not be reached.
 */
export const AGENT_UPDATE_GRACE_MS: number = RESTART_DEADLINE_MS;
export const AGENT_CONNECTED_PILL_MS: number = 2_000;

export type AgentLossNotice =
  | { readonly kind: 'none' }
  /** Lost under a second ago: nothing shown yet. */
  | { readonly kind: 'quiet'; readonly updating: boolean }
  | { readonly kind: 'pill'; readonly updating: boolean }
  /** The grace is over, or a first connection failed: the dialog may open. */
  | { readonly kind: 'escalated' }
  /** Back, after something was shown. */
  | { readonly kind: 'connected' };

const NONE: AgentLossNotice = { kind: 'none' };

export const agentLossNotice: ValueStore<AgentLossNotice> = createValueStore<AgentLossNotice>('agent-loss-notice', NONE);

/** Whether a loss is still in its grace: what holds the dialog back. */
export function isWithinGrace(notice: AgentLossNotice): boolean {
  return notice.kind === 'quiet' || notice.kind === 'pill';
}

export interface AgentRestartDeps {
  on: (event: string, handler: (payload: unknown) => void) => void;
  after: WindowTimer;
  show: (notice: AgentLossNotice) => void;
  /** Whether a "Restart to update" is under way (restart-controller.ts), read when the loss begins. */
  updating: () => boolean;
}

export function installAgentRestartNotice(deps: AgentRestartDeps): void {
  let connected: boolean = false;
  let current: AgentLossNotice = NONE;
  let cancels: Array<() => void> = [];

  const set = (next: AgentLossNotice): void => {
    current = next;
    deps.show(next);
  };
  const cancelAll = (): void => {
    for (const cancel of cancels) cancel();
    cancels = [];
  };

  const lost = (): void => {
    if (!connected) {
      if (current.kind === 'none') set({ kind: 'escalated' });
      return;
    }
    connected = false;
    cancelAll();
    const updating: boolean = deps.updating();
    set({ kind: 'quiet', updating });
    cancels = [
      deps.after((): void => set({ kind: 'pill', updating }), AGENT_PILL_DELAY_MS),
      deps.after((): void => set({ kind: 'escalated' }), updating ? AGENT_UPDATE_GRACE_MS : AGENT_GRACE_MS),
    ];
  };
  const up = (): void => {
    connected = true;
    // "Up" is said twice (the socket's state, then the connection): the second leaves the timer
    // that hides "Connected" running.
    if (current.kind === 'connected') return;
    cancelAll();
    if (current.kind === 'pill' || current.kind === 'escalated') {
      set({ kind: 'connected' });
      cancels = [deps.after((): void => set(NONE), AGENT_CONNECTED_PILL_MS)];
    } else {
      set(NONE);
    }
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
