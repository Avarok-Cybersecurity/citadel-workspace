/**
 * The calendars the Calendar column can show (CalendarSide.tsx): the workspace's, then each chat
 * the member is in that the Calendar was added to, one entry per chat. Pure: the installs, the
 * member and the chat labels are inputs.
 */
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { chatOfScope } from '@/lib/calendar/sources/calendar-sources';

export const WORKSPACE_CALENDAR: string = 'workspace';

export type SideCalendar =
  | { readonly id: typeof WORKSPACE_CALENDAR; readonly label: string; readonly chat: null }
  | { readonly id: string; readonly label: string; readonly chat: ChatPlace };

const chatId = (chat: ChatPlace): string => (chat.kind === 'group_chat' ? `group:${chat.groupId}` : `peer:${chat.peer}`);

export function sideCalendars(installs: readonly AppInstall[], me: string, chatLabel: (chat: ChatPlace) => string): SideCalendar[] {
  const chats: Map<string, ChatPlace> = new Map<string, ChatPlace>();
  for (const install of installs) {
    if (install.app_id !== CALENDAR_APP_ID || install.state !== 'Active') continue;
    const chat: ChatPlace | null = chatOfScope(install.scope, me);
    if (chat !== null && !chats.has(chatId(chat))) chats.set(chatId(chat), chat);
  }
  const workspace: SideCalendar = { id: WORKSPACE_CALENDAR, label: 'Workspace', chat: null };
  return [workspace, ...[...chats].map(([id, chat]: [string, ChatPlace]): SideCalendar => ({ id, label: chatLabel(chat), chat }))];
}
