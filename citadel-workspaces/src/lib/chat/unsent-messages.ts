/**
 * The messages this page holds and no agent has taken: on their way, or refused and waiting for Retry.
 *
 * The page is their only copy, so while there is one the page does not reload by itself
 * (pwa/reload-safety.ts). A reload that has to happen carries them (draft-handoff.ts), and the chat
 * they were written in shows them again as not sent. Nothing here sends anything.
 */
import type { LinkCard } from '@/lib/chat/link-card/link-card';
import { holdReload } from '@/lib/pwa/reload-safety';
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** The chat a message was written in, and the account that wrote it. */
export interface UnsentPlace {
  readonly cid: bigint;
  /** The account's workspace server; empty while this tab does not know it. */
  readonly server: string;
  readonly conversationKey: string;
  readonly chatName: string;
  /** The address the chat was open at. */
  readonly path: string;
}

export interface UnsentMessage {
  readonly id: string;
  /** Null where the tab knew no account: such a message is held, but never carried or shown elsewhere. */
  readonly place: UnsentPlace | null;
  readonly timestamp: number;
  readonly content: string;
  readonly messageType: 'text' | 'markdown';
  readonly reply_to: string | null;
  readonly card: LinkCard | null;
  readonly state: 'sending' | 'failed';
  /** Why the last attempt failed. */
  readonly error: string | null;
  /** A reload cut off an attempt's answer, so it may have gone. */
  readonly unconfirmed: boolean;
}

/** A message unsent for less than this is an ordinary send, and nothing is said about it. */
export const ORDINARY_SEND_MS: number = 3_000;

export const unsentMessages: ValueStore<readonly UnsentMessage[]> = createValueStore<readonly UnsentMessage[]>('unsent-messages', []);
/** Those worth telling the person about. */
export const unsentToTell: ValueStore<readonly UnsentMessage[]> = createValueStore<readonly UnsentMessage[]>('unsent-to-tell', []);

let releaseReload: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function told(now: number): void {
  clearTimeout(timer);
  const all: readonly UnsentMessage[] = unsentMessages.get();
  const young = (m: UnsentMessage): boolean => now - m.timestamp < ORDINARY_SEND_MS;
  const tell: readonly UnsentMessage[] = all.filter((m: UnsentMessage): boolean => !young(m));
  const before: readonly UnsentMessage[] = unsentToTell.get();
  if (tell.length !== before.length || tell.some((m: UnsentMessage, i: number): boolean => m !== before[i])) unsentToTell.set(tell);
  const waits: number[] = all.filter(young).map((m: UnsentMessage): number => m.timestamp + ORDINARY_SEND_MS - now);
  if (waits.length > 0) timer = setTimeout((): void => told(Date.now()), Math.min(...waits));
}

function write(next: readonly UnsentMessage[]): void {
  if (next.length > 0) releaseReload ??= holdReload('unsent message');
  unsentMessages.set(next);
  told(Date.now());
  if (next.length > 0) return;
  releaseReload?.();
  releaseReload = null;
}

export function unsentMessage(id: string): UnsentMessage | null {
  return unsentMessages.get().find((m: UnsentMessage): boolean => m.id === id) ?? null;
}

/** Holds a message the moment Send is pressed. */
export function holdUnsent(message: Pick<UnsentMessage, 'id' | 'place' | 'timestamp' | 'content' | 'messageType' | 'reply_to' | 'card'>): void {
  write([...unsentMessages.get(), { ...message, state: 'sending', error: null, unconfirmed: false }]);
}

/** An agent or the server has it, or the person deleted it. */
export function releaseUnsent(id: string): void {
  if (unsentMessage(id) !== null) write(unsentMessages.get().filter((m: UnsentMessage): boolean => m.id !== id));
}

function change(id: string, to: Partial<UnsentMessage>): void {
  write(unsentMessages.get().map((m: UnsentMessage): UnsentMessage => (m.id === id ? { ...m, ...to } : m)));
}

export function failUnsent(id: string, error: string): void {
  if (unsentMessage(id) !== null) change(id, { state: 'failed', error });
}

/** Takes a refused message for another attempt; null when it is gone or already on its way. */
export function retryUnsent(id: string, content: string | null): UnsentMessage | null {
  const held: UnsentMessage | null = unsentMessage(id);
  if (held === null || held.state !== 'failed') return null;
  change(id, { state: 'sending', error: null, ...(content === null ? {} : { content }) });
  return unsentMessage(id);
}

/**
 * The refused messages of this chat of this account. A cid names one account of the agent; the
 * workspace's server is compared as well wherever both sides know it.
 */
export function failedIn(place: UnsentPlace): readonly UnsentMessage[] {
  return unsentMessages.get().filter(({ state, place: at }: UnsentMessage): boolean => state === 'failed' && at !== null
    && at.cid === place.cid && at.conversationKey === place.conversationKey
    && (at.server === place.server || at.server === '' || place.server === ''));
}

/** Puts back what a reload carried; one held already stays as it is. */
export function restoreUnsent(carried: readonly UnsentMessage[]): void {
  const added: UnsentMessage[] = carried.filter((m: UnsentMessage): boolean => unsentMessage(m.id) === null);
  if (added.length > 0) write([...unsentMessages.get(), ...added]);
}

/** Forgets the messages of the account `cid`; one still on its way is the transport's to finish. */
export function dropUnsentOf(cid: bigint): void {
  write(unsentMessages.get().filter((m: UnsentMessage): boolean => m.place?.cid !== cid));
}

export function clearUnsentForTests(): void {
  write([]);
}
