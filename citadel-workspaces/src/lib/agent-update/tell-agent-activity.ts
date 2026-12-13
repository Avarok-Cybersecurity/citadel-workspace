/**
 * Tells the agent whether this browser is in use, so its updater does not install, and restart,
 * under a window someone is using (citadel-internal-service updater/policy.rs `away`: a
 * connection that never reports does not hold an install back). The leader window holds the one
 * socket, so it speaks for every window: the latest input of any live window, and whether any is
 * busy. Agents from 0.15.21 on understand `UpdateSetActivity`. Pure: `send` is the socket.
 */
import { liveReports, type WindowReport } from './idle-install';

export interface ActivityRequest {
  readonly UpdateSetActivity: { readonly request_id: string; readonly idle_since_ms: bigint; readonly busy: boolean };
}

export interface BrowserActivity {
  readonly reports: readonly WindowReport[];
  readonly nowMs: number;
  readonly staleMs: number;
  /** Whether this window holds the agent's socket. */
  readonly leader: boolean;
}

export function tellAgentActivity(activity: BrowserActivity, send: (request: ActivityRequest) => void): void {
  if (!activity.leader) return;
  const live: WindowReport[] = liveReports(activity.reports, activity.nowMs, activity.staleMs);
  if (live.length === 0) return;
  send({
    UpdateSetActivity: {
      request_id: crypto.randomUUID(),
      idle_since_ms: BigInt(Math.max(...live.map((r: WindowReport) => r.lastInputMs))),
      busy: live.some((r: WindowReport) => r.busy.length > 0),
    },
  });
}
