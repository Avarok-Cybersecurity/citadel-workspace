/**
 * Who a held message is waiting for, and the words for it.
 *
 * A message to someone who has not accepted your request waits until they do.
 * Its bubble says so, naming them, and the composer says so before you write it.
 *
 * `null` means nobody: the chat is with a contact, or it is a group chat, which
 * has no registration to wait for. That is also what a bubble outside a direct
 * chat reads, which is why it is this context's value when none is provided.
 */
import { createContext, type Context } from 'react';

export const AwaitingAcceptContext: Context<string | null> = createContext<string | null>(null);

export function sendsWhenAcceptedCopy(peerName: string): string {
  return `Sends when ${peerName} accepts`;
}

/**
 * The message box's hint while the request is open. Short enough for one line of a 390px phone:
 * with the name in it ("Message Ada Lovelace — it sends when they accept") it took two, and the
 * header already says who the chat is with.
 */
export function awaitingAcceptPlaceholder(): string {
  return 'Sends when they accept';
}
