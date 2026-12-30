/** The schemas of a conversation's look (ABI minor 3), for conversation-schemas.ts. */
import type { ConversationBot } from '../sdk/generated/ConversationBot';
import type { ConversationClaim } from '../sdk/generated/ConversationClaim';
import type { ConversationCopy } from '../sdk/generated/ConversationCopy';
import type { ConversationGuide } from '../sdk/generated/ConversationGuide';
import type { ConversationLook } from '../sdk/generated/ConversationLook';
import type { ConversationSection } from '../sdk/generated/ConversationSection';
import type { ConversationStatus } from '../sdk/generated/ConversationStatus';
import type { ConversationStep } from '../sdk/generated/ConversationStep';
import type { DialogAction } from '../sdk/generated/DialogAction';
import { array, bool, literal, nullable, str, struct, type Schema } from './schema';

const claim: Schema<ConversationClaim> = struct<ConversationClaim>({ provider: str, model: str });
export const bot: Schema<ConversationBot> = struct<ConversationBot>({ key: str, claim: nullable(claim) });

const section: Schema<ConversationSection> = struct<ConversationSection>({ id: str, label: str, icon: literal('tiles', 'notes', 'tree', 'bell', 'machine', 'setup') });

export const lookOf = (action: Schema<DialogAction>): Schema<ConversationLook> => struct<ConversationLook>({
  skin: literal('plain', 'landscape'), title: str, subtitle: str, sections: array(section), section: nullable(str),
  layout: literal('notes', 'tiles'), loading: bool, add: nullable(action),
});

const status: Schema<ConversationStatus> = struct<ConversationStatus>({ kind: literal('waiting', 'done', 'late'), text: str });

export const guideOf = (copy: Schema<ConversationCopy>): Schema<ConversationGuide> => {
  const step: Schema<ConversationStep> = struct<ConversationStep>({ heading: str, lines: array(str), copy: nullable(copy) });
  return struct<ConversationGuide>({ steps: array(step), status: nullable(status) });
};
