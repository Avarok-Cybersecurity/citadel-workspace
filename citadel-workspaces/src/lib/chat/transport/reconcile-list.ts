/**
 * How a conversation's rendered list takes an arrival or a settled send without moving what is shown.
 *
 * The reader's own message is on screen from the moment of Send (optimistic-send.ts), under a local
 * id. When the transport's copy arrives it takes that bubble's place: same position, same React key
 * (`renderKey`), so nothing remounts, flickers or jumps. An arrival is inserted after the last
 * message no newer than it and never re-sorts the rest: a whole-list sort reordered quick sends
 * whose stored times differ from the times shown while they were sent. Pure.
 */
import type { ChatMessage } from './chat-transport';

/** The key a bubble is rendered under: the id it was first shown with. */
export const renderKeyOf = (message: Pick<ChatMessage, 'id' | 'renderKey'>): string => message.renderKey ?? message.id;

const holds = (list: readonly ChatMessage[], id: string): boolean => list.some((m: ChatMessage): boolean => m.id === id);

export function appended(prev: ChatMessage[], message: ChatMessage): ChatMessage[] {
  if (holds(prev, message.id)) return prev;
  let at: number = prev.length;
  while (at > 0 && prev[at - 1].timestamp > message.timestamp) at -= 1;
  return [...prev.slice(0, at), message, ...prev.slice(at)];
}

/**
 * The local copy `localId` becomes the transport's `message`, where the local copy was. A copy of
 * `message` already shown elsewhere is folded into it: that one may carry a later status.
 */
export function replaced(prev: ChatMessage[], localId: string, message: ChatMessage): ChatMessage[] {
  const at: number = prev.findIndex((m: ChatMessage): boolean => m.id === localId);
  if (at === -1) return appended(prev, message);
  const shown: ChatMessage | undefined = message.id === localId ? undefined : prev.find((m: ChatMessage): boolean => m.id === message.id);
  const settled: ChatMessage = { ...message, ...shown, renderKey: renderKeyOf(prev[at]) };
  const next: ChatMessage[] = [];
  prev.forEach((m: ChatMessage, i: number): void => {
    if (i === at) next.push(settled);
    else if (m.id !== message.id) next.push(m);
  });
  return next;
}
