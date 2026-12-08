/**
 * The window's side of the agent's reminders (calendar-background.ts `AgentReminders`): whether
 * the agent takes app notices (capabilities.ts `appNotices`, which every new socket answers
 * again), the session's reminders handed to it, and the reminders it fired listed in the bell.
 */
import type { AppNotice, AppNoticeNotification } from 'citadel-internal-service-wasm-client';
import { appNotices } from '@/lib/agent-conversations/capabilities';
import { eventEmitter } from '@/lib/event-emitter';
import { notificationService } from '@/lib/notification-service/service';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { syncRemindersToAgent } from './agent-reminders';
import type { AgentReminders } from './calendar-background';
import { firedReminderEntry, firedReminderOf } from './fired-reminders';
import { browserArrivalGate } from '@/lib/sessions/arrival-gate-browser';
import type { ArrivalGate } from '@/lib/sessions/arrival-gate';

export function pageAgentReminders(appName: string): AgentReminders {
  return {
    takes: (): boolean => appNotices.get(),
    onTakesChange: (listener: () => void): (() => void) => appNotices.subscribe(listener),
    sync: async (notices: readonly AppNotice[]): Promise<void> => {
      const cid: bigint | null = await getCurrentCid();
      if (cid === null) throw new Error('no session is signed in to hand the reminders to');
      await syncRemindersToAgent(cid, notices);
    },
    listFired: (): (() => void) => {
      // A reminder the agent fires as the session signs in waits for this window to act as it
      // (sessions/held-arrivals); another session's, in a window that does not, is not listed.
      const gate: ArrivalGate<AppNoticeNotification> = browserArrivalGate<AppNoticeNotification, bigint>({
        label: 'calendar reminders',
        self: getCurrentCid,
        cidOf: (self: bigint): bigint => self,
        deliver: async (fired: AppNoticeNotification): Promise<void> => {
          notificationService.addNotification(firedReminderEntry(fired, appName));
        },
        notOurs: (): void => {},
      });
      const unsubscribe: () => void = eventEmitter.on('websocket-message', (message: unknown): void => {
        const fired: AppNoticeNotification | null = firedReminderOf(message);
        if (fired !== null) gate.offer(fired, fired.cid);
      });
      return (): void => { unsubscribe(); gate.stop(); };
    },
  };
}
