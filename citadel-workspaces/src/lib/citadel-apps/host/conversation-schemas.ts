/** The argument schemas of the `conversation` ops, for op-args.ts. */
import type { OpArgs } from '../sdk/generated/AbiConstants';
import type { ConversationAck } from '../sdk/generated/ConversationAck';
import type { ConversationAside } from '../sdk/generated/ConversationAside';
import type { ConversationCard } from '../sdk/generated/ConversationCard';
import type { ConversationComposer } from '../sdk/generated/ConversationComposer';
import type { ConversationCopy } from '../sdk/generated/ConversationCopy';
import type { ConversationFace } from '../sdk/generated/ConversationFace';
import type { ConversationField } from '../sdk/generated/ConversationField';
import type { ConversationItem } from '../sdk/generated/ConversationItem';
import type { ConversationLine } from '../sdk/generated/ConversationLine';
import type { ConversationParty } from '../sdk/generated/ConversationParty';
import type { ConversationRow } from '../sdk/generated/ConversationRow';
import type { ConversationView } from '../sdk/generated/ConversationView';
import type { DialogAction } from '../sdk/generated/DialogAction';
import { array, bool, nullable, str, struct, tagged, u32, u64, type Schema } from './schema';

export const dialogAction: Schema<DialogAction> = struct<DialogAction>({ id: str, label: str });

const timed: Schema<ConversationLine> = struct<ConversationLine>({ text: str, at_ms: nullable(u64) });
const party: Schema<ConversationParty> = struct<ConversationParty>({ id: str, name: str, state: timed, lines: array(str), group: nullable(str), writable: bool });
const composer: Schema<ConversationComposer> = tagged<ConversationComposer>(['absent'], { off: struct({ why: str }), on: struct({ max_bytes: u32 }) });
const item: Schema<ConversationItem> = struct<ConversationItem>({ title: str, lines: array(timed) });
const aside: Schema<ConversationAside> = struct<ConversationAside>({ heading: str, items: array(item), empty: str });
const view: Schema<ConversationView> = struct<ConversationView>({
  notice: nullable(timed), audience: str, empty: timed, parties: array(party), everyone: str, composer, asides: array(aside), actions: array(dialogAction),
});
const copy: Schema<ConversationCopy> = struct<ConversationCopy>({ label: str, text: str });
const field: Schema<ConversationField> = struct<ConversationField>({ label: str, hint: str, max_chars: u32 });
const card: Schema<ConversationCard> = struct<ConversationCard>({
  heading: str, lines: array(str), copy: nullable(copy), words: array(str), field: nullable(field), error: nullable(str), busy: bool, actions: array(dialogAction),
});
const face: Schema<ConversationFace> = tagged<ConversationFace>([], { card, view });
const ack: Schema<ConversationAck> = struct<ConversationAck>({ by: str, at_ms: u64, text: nullable(str) });
const row: Schema<ConversationRow> = struct<ConversationRow>({
  id: str, from: str, sender: str, own: bool, to: array(str), to_label: nullable(str), at_ms: u64, text: str, waiting: nullable(str), acks: array(ack),
});

export const conversationShow: Schema<OpArgs['ConversationShow']> = struct<OpArgs['ConversationShow']>({ face });
export const conversationRows: Schema<OpArgs['ConversationRows']> = struct<OpArgs['ConversationRows']>({ put: array(row), gone: array(str) });
export const conversationAnswer: Schema<OpArgs['ConversationAnswer']> = struct<OpArgs['ConversationAnswer']>({ send: u32, refused: nullable(str) });
