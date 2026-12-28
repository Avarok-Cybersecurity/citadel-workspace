/**
 * Unsent messages as a reload carries them, in this tab's sessionStorage beside the drafts
 * (draft-handoff.ts): written just before, read back and removed by the next load. JSON, with the
 * account's cid as digits. One still on its way is carried as one that may have gone.
 */
import type { LinkCard } from '@/lib/chat/link-card/link-card';
import type { UnsentMessage, UnsentPlace } from './unsent-messages';

/** The messages as text, without those of no known account: nobody could be shown them again. */
export function unsentToText(messages: readonly UnsentMessage[]): string {
  return JSON.stringify(messages.filter((m: UnsentMessage): boolean => m.place !== null).map((m: UnsentMessage) => {
    const { cid, ...at }: UnsentPlace = m.place as UnsentPlace;
    const cutOff: boolean = m.state === 'sending';
    return {
      ...m, place: { ...at, cid: cid.toString() }, state: 'failed',
      error: m.error, unconfirmed: cutOff || m.unconfirmed,
    };
  }));
}

const record = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : null);
const text = (v: unknown): v is string => typeof v === 'string';
const textOrNull = (v: unknown): v is string | null => v === null || text(v);

function readPlace(raw: unknown): UnsentPlace | null {
  const p: Record<string, unknown> | null = record(raw);
  if (p === null || !text(p.cid) || !/^[1-9]\d*$/.test(p.cid) || !text(p.server) || !text(p.conversationKey) || !text(p.chatName) || !text(p.path)) return null;
  return { cid: BigInt(p.cid), server: p.server, conversationKey: p.conversationKey, chatName: p.chatName, path: p.path };
}

function readMessage(raw: unknown): UnsentMessage | null {
  const m: Record<string, unknown> | null = record(raw);
  const place: UnsentPlace | null = readPlace(m?.place);
  if (m === null || place === null || !text(m.id) || !text(m.content) || typeof m.timestamp !== 'number'
    || (m.messageType !== 'text' && m.messageType !== 'markdown') || !textOrNull(m.reply_to) || !textOrNull(m.error) || typeof m.unconfirmed !== 'boolean') return null;
  return {
    id: m.id, place, timestamp: m.timestamp, content: m.content, messageType: m.messageType, reply_to: m.reply_to,
    // Written by this app into this tab's own storage, and read again as a stranger's by the bubble (link-card.ts).
    card: record(m.card) as LinkCard | null, state: 'failed', error: m.error, unconfirmed: m.unconfirmed,
  };
}

/** What `unsentToText` wrote; anything that is not its shape is left out. */
export function unsentFromText(raw: string): readonly UnsentMessage[] {
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed.map(readMessage).filter((m: UnsentMessage | null): m is UnsentMessage => m !== null) : [];
}
