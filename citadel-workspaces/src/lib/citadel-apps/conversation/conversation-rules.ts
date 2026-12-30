/**
 * The bounds of a conversation an app shows, as the ABI states them (calls/conversation.rs).
 * Pure: the store refuses a call these refuse, whole, with `Refused::Limit("conversation")`.
 */
import {
  CONVERSATION_MAX_ENTRIES, CONVERSATION_MAX_LINE_CHARS, CONVERSATION_MAX_ROWS, CONVERSATION_MAX_ROWS_PER_CALL, CONVERSATION_MAX_TEXT_CHARS,
} from '../sdk/generated/AbiConstants';
import type { ConversationAck } from '../sdk/generated/ConversationAck';
import type { ConversationCard } from '../sdk/generated/ConversationCard';
import type { ConversationFace } from '../sdk/generated/ConversationFace';
import type { ConversationLine } from '../sdk/generated/ConversationLine';
import type { ConversationRow } from '../sdk/generated/ConversationRow';
import type { ConversationRows } from '../sdk/generated/ConversationRows';
import type { ConversationView } from '../sdk/generated/ConversationView';
import type { DialogAction } from '../sdk/generated/DialogAction';
import { botFits, guideFits } from './conversation-look-rules';

/** Code points, as Rust's `chars().count()`; the cheap comparison first, since most lines are short. */
const within = (text: string, max: number): boolean => text.length <= max || [...text].length <= max;
const line = (text: string | null): boolean => text === null || within(text, CONVERSATION_MAX_LINE_CHARS);
const timed = (said: ConversationLine): boolean => line(said.text);
const body = (text: string | null): boolean => text === null || within(text, CONVERSATION_MAX_TEXT_CHARS);
const few = <T>(list: readonly T[], fits: (entry: T) => boolean): boolean => list.length <= CONVERSATION_MAX_ENTRIES && list.every(fits);
const unique = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;

const actionsFit = (actions: readonly DialogAction[]): boolean => few(actions, (a) => line(a.id) && line(a.label)) && unique(actions.map((a) => a.id));

function cardFits(c: ConversationCard): boolean {
  return line(c.heading) && few(c.lines, line) && few(c.words, line) && line(c.error) && actionsFit(c.actions)
    && (c.copy === null || (line(c.copy.label) && body(c.copy.text)))
    && (c.field === null || (line(c.field.label) && line(c.field.hint) && c.field.max_chars <= CONVERSATION_MAX_TEXT_CHARS)) && guideFits(c.guide);
}

function viewFits(v: ConversationView): boolean {
  return (v.notice === null || timed(v.notice)) && line(v.audience) && timed(v.empty) && line(v.everyone) && actionsFit(v.actions)
    && (typeof v.composer === 'string' || !('off' in v.composer) || line(v.composer.off.why))
    && few(v.parties, (p) => line(p.id) && line(p.name) && timed(p.state) && line(p.group) && few(p.lines, line) && botFits(p.bot)) && unique(v.parties.map((p) => p.id))
    && few(v.asides, (a) => line(a.heading) && line(a.empty) && few(a.items, (i) => line(i.title) && few(i.lines, timed) && botFits(i.bot)));
}

export function faceFits(face: ConversationFace): boolean {
  return 'card' in face ? cardFits(face.card) : viewFits(face.view);
}

const rowFits = (r: ConversationRow): boolean =>
  line(r.id) && line(r.from) && line(r.sender) && line(r.to_label) && line(r.waiting) && body(r.text) && few(r.to, line)
  && few(r.acks, (a: ConversationAck) => line(a.by) && body(a.text)) && botFits(r.bot);

const byTime = (a: ConversationRow, b: ConversationRow): number => (a.at_ms < b.at_ms ? -1 : a.at_ms > b.at_ms ? 1 : a.id < b.id ? -1 : 1);

/** The rows after a call, in time order; null when the call breaks a bound. */
export function rowsAfter(kept: readonly ConversationRow[], { put, gone }: ConversationRows): readonly ConversationRow[] | null {
  if (put.length > CONVERSATION_MAX_ROWS_PER_CALL || gone.length > CONVERSATION_MAX_ROWS_PER_CALL || !put.every(rowFits)) return null;
  const rows: Map<string, ConversationRow> = new Map(kept.map((r: ConversationRow): [string, ConversationRow] => [r.id, r]));
  for (const id of gone) rows.delete(id);
  for (const r of put) rows.set(r.id, r);
  return rows.size > CONVERSATION_MAX_ROWS ? null : [...rows.values()].sort(byTime);
}
