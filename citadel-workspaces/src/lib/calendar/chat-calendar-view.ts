/**
 * What a chat's Calendar shows: the chat's own install of the Calendar, if it has one, and whether
 * it can run for this member now. The Calendar is one app tab of the chat, so this is the
 * conversation's app view (conversation-app-view.ts) for the Calendar. Pure.
 */
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import { conversationAppView, type ConversationAppView } from '@/lib/citadel-apps/conversation-app-view';
import { CALENDAR_APP_ID } from './app-id';

export type ChatCalendarView = ConversationAppView;

export function chatCalendarView(facts: ZoneFacts, chat: ChatPlace): ChatCalendarView {
  return conversationAppView(facts, { kind: 'chat', chat }, CALENDAR_APP_ID);
}
