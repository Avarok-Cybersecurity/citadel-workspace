/**
 * A call that rang while another was live: declined as busy, and said here, with the ways out.
 *
 * The caller hears "already on another call". Without this, the person being called heard
 * nothing at all, so a call that only looked live (held-call.ts ends the ones that are not)
 * could not even be noticed, let alone ended. A 1:1 caller can also be switched to: this call
 * ends and the caller is called back, as they called (CallProvider handles the request).
 */
import { toast } from 'sonner';
import { eventEmitter } from '@/lib/event-emitter';
import type { DeclinedInvite } from '@/lib/call/call-manager-internals';
import { incompatibleInviteMessage, type IncompatibleInvite } from '@/lib/call/media-wire-mismatch';

/** Asks the provider, which owns starting calls, to end this call and call the caller back. */
export const CALL_SWITCH_REQUESTED: string = 'call:switch-requested';

export interface BusyNoticeChoices {
  endCurrent: () => void;
  switchTo: (declined: DeclinedInvite) => void;
}

interface NoticeButton { label: string; onClick: () => void }

export interface BusyNotice {
  title: string;
  description: string;
  action: NoticeButton;
  /** The second button, beside the action; absent when there is only one way out. */
  cancel: NoticeButton | null;
}

export function busyNotice(declined: DeclinedInvite, choices: BusyNoticeChoices): BusyNotice {
  const caller: string = declined.caller.username;
  const title: string = `Incoming call from ${caller}: you're already in a call.`;
  const end: NoticeButton = { label: 'End my call', onClick: choices.endCurrent };
  if (!declined.direct) return { title, description: `End this call and ask ${caller} to call again.`, action: end, cancel: null };
  return {
    title,
    description: `Switch to end this call and call ${caller} back, or end it and ask them to call again.`,
    action: { label: 'Switch to this call', onClick: (): void => choices.switchTo(declined) },
    cancel: end,
  };
}

/** The choices a tab's call runtime offers: end through its manager, switch through the provider. */
export function busyNoticeChoices(endCurrent: () => void): BusyNoticeChoices {
  return { endCurrent, switchTo: (declined: DeclinedInvite): void => eventEmitter.emit<DeclinedInvite>(CALL_SWITCH_REQUESTED, declined) };
}

/** An invite this end declined because the two speak different media wire versions. */
export function announceIncompatibleInvite(invite: IncompatibleInvite): void {
  toast(incompatibleInviteMessage(invite));
}

export function announceDeclinedWhileBusy(declined: DeclinedInvite, choices: BusyNoticeChoices): void {
  const notice: BusyNotice = busyNotice(declined, choices);
  toast(notice.title, { description: notice.description, action: notice.action, ...(notice.cancel ? { cancel: notice.cancel } : {}) });
}
