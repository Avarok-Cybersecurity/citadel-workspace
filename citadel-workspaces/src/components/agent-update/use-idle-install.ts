/**
 * Installs a downloaded agent update once nobody is using the app (lib/agent-update/idle-install.ts):
 * every window reports when it was last used and what keeps it busy (window-activity.ts) over a
 * BroadcastChannel, and the leader window, the one holding the agent's socket, asks the agent to
 * install when the setting is on and every window is idle. The leader also tells the agent, on each
 * connect and report, so the agent's own install waits too (tell-agent-activity.ts). Each version is asked for once per
 * window; an install that fails shows its error and is not retried by itself. The accounts stay signed in: the
 * browser hands its mirrored sessions back to the agent that returns.
 */
import { useEffect } from 'react';
import { startUpdate } from '@/lib/update/start-update';
import { tellAgentActivity, type ActivityRequest } from '@/lib/agent-update/tell-agent-activity';
import { sendToAgent } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { heldBack, idleVerdict, installNow, type BusyReason, type IdleVerdict, type UpdaterNow } from '@/lib/agent-update/idle-install';
import { isWindowReport, startWindowActivity, type ActivityPorts, type Said, type WindowActivity } from '@/lib/agent-update/window-activity';
import { agentUpdate, installHeldBack, updaterSettings, type AgentUpdate, type UpdaterSettings } from '@/lib/agent-update/update-state';
import { exportDrafts } from '@/lib/chat/draft-store';
import { debugLog } from '@/lib/debug-config';
import { fileTransferService } from '@/lib/file-transfer/service';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { reloadHolds, type ReloadHold } from '@/lib/pwa/reload-safety';
import { INTERVAL } from '@/lib/timeout-constants';

const CHANNEL: string = 'citadel-window-activity';
const INPUT: readonly string[] = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
const HOLD_BUSY: Readonly<Record<ReloadHold, BusyReason>> = { call: 'call', upload: 'transfer', 'unsaved edit': 'unsaved', 'message edit': 'unsaved', 'chosen file': 'draft', 'unsent message': 'unsent' };
/** A window that has missed three reports in a row is closed or frozen. */
const STALE_MS: number = INTERVAL.AUTO_UPDATE_REPORT_MS * 3;

/** The versions this window has asked the agent to install. */
const asked: Set<string> = new Set<string>();

function busyNow(): BusyReason[] {
  const busy: BusyReason[] = reloadHolds().map((h: ReloadHold) => HOLD_BUSY[h]);
  if (fileTransferService.getActiveTransfers().length > 0) busy.push('transfer');
  if (exportDrafts().length > 0) busy.push('draft');
  return busy;
}

function pageActivityPorts(channel: BroadcastChannel): ActivityPorts {
  return {
    now: (): number => Date.now(),
    onInput: (run: () => void): (() => void) => {
      INPUT.forEach((type: string): void => window.addEventListener(type, run, { capture: true, passive: true }));
      return (): void => INPUT.forEach((type: string): void => window.removeEventListener(type, run, { capture: true }));
    },
    busyNow,
    post: (said: Said): void => channel.postMessage(said),
    listen: (heard: (said: Said) => void): (() => void) => {
      const on = (e: MessageEvent<unknown>): void => { if (isWindowReport(e.data)) heard(e.data); };
      channel.addEventListener('message', on);
      return (): void => channel.removeEventListener('message', on);
    },
    every: (ms: number, run: () => void): (() => void) => {
      const id: number = window.setInterval(run, ms);
      return (): void => window.clearInterval(id);
    },
  };
}

/** Before the agent's own install check can run: on every connect, then with each report. */
function tellAgent(activity: WindowActivity): void {
  tellAgentActivity(
    { reports: activity.reports(), nowMs: Date.now(), staleMs: STALE_MS, leader: instanceManager.isLeader },
    (request: ActivityRequest): void => {
      sendToAgent(request as unknown as Record<string, unknown>)
        .catch((e: unknown): void => debugLog('AgentUpdate', 'the agent did not hear this browser is in use', e));
    },
  );
}

function consider(activity: WindowActivity): void {
  const settings: UpdaterSettings | null = updaterSettings.get();
  const update: AgentUpdate | null = agentUpdate.get();
  if (settings === null) return;
  const verdict: IdleVerdict = idleVerdict(activity.reports(), Date.now(), INTERVAL.AUTO_UPDATE_IDLE_MS, STALE_MS);
  const now: UpdaterNow = { autoInstall: settings.autoInstall, ready: update?.ready === true ? update.latest : null, lastError: settings.lastError, asked };
  installHeldBack.set(heldBack(now, verdict));
  if (!instanceManager.isLeader) return;
  const version: string | null = installNow(now, verdict);
  if (version === null) return;
  asked.add(version);
  // The same press as the banner's, without the press (lib/update/start-update.ts): the agent is asked
  // through the window's one restart, so the page knows its absence is the install (restart-phase.ts),
  // and a newer page build waiting here is taken with it, in one reload.
  startUpdate({ version, from: settings.current });
}

export function useIdleInstall(): void {
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      console.warn('[agent-update] this browser cannot tell its windows apart, so updates install only when no account is signed in');
      return undefined;
    }
    const channel: BroadcastChannel = new BroadcastChannel(CHANNEL);
    const activity: WindowActivity = startWindowActivity(pageActivityPorts(channel), crypto.randomUUID(), INTERVAL.AUTO_UPDATE_REPORT_MS);
    const timer: number = window.setInterval((): void => { tellAgent(activity); consider(activity); }, INTERVAL.AUTO_UPDATE_REPORT_MS);
    const offConnected: () => void = eventEmitter.on('on-ws-connection-success', (): void => tellAgent(activity));
    tellAgent(activity);
    return (): void => {
      offConnected();
      window.clearInterval(timer);
      activity.stop();
      channel.close();
    };
  }, []);
}
