import { connectionManager } from '@/lib/connection';
import type { StoredSession } from '@/types/session-types';
import type { ChatSelf } from '@/lib/chat/transport/chat-transport';
import type { UnsentPlace } from './unsent-messages';

/** This chat, for the messages written in it that no agent has taken yet; null until the tab knows its account. */
export function unsentPlace(self: ChatSelf | null, conversationKey: string, chatName: string): UnsentPlace | null {
  if (self === null) return null;
  const session: StoredSession | undefined = connectionManager.getStoredSessionsArray().find((s: StoredSession): boolean => s.cid === self.cid);
  return { cid: self.cid, server: session?.serverAddress ?? '', conversationKey, chatName, path: `${window.location.pathname}${window.location.search}` };
}
