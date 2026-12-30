/**
 * The bounds of a conversation's look (ABI minor 3), beside conversation-rules.ts. Pure. A look
 * names things the page draws; it carries no colour, picture, link or markup of the app's.
 */
import { CONVERSATION_MAX_ENTRIES, CONVERSATION_MAX_LINE_CHARS, CONVERSATION_MAX_TEXT_CHARS } from '../sdk/generated/AbiConstants';
import type { ConversationBot } from '../sdk/generated/ConversationBot';
import type { ConversationGuide } from '../sdk/generated/ConversationGuide';
import type { ConversationLook } from '../sdk/generated/ConversationLook';

/** As many as the navigation pill holds at 390 px with a word under each. */
export const LOOK_MAX_SECTIONS: number = 5;

const within = (text: string, max: number): boolean => text.length <= max || [...text].length <= max;
const line = (text: string): boolean => within(text, CONVERSATION_MAX_LINE_CHARS);

export function botFits(bot: ConversationBot | null | undefined): boolean {
  if (bot === null || bot === undefined) return true;
  return line(bot.key) && (bot.claim === null || (line(bot.claim.provider) && line(bot.claim.model)));
}

export function guideFits(guide: ConversationGuide | null | undefined): boolean {
  if (guide === null || guide === undefined) return true;
  return guide.steps.length <= CONVERSATION_MAX_ENTRIES && (guide.status === null || line(guide.status.text))
    && guide.steps.every((s) => line(s.heading) && s.lines.length <= CONVERSATION_MAX_ENTRIES && s.lines.every(line)
      && (s.copy === null || (line(s.copy.label) && within(s.copy.text, CONVERSATION_MAX_TEXT_CHARS))));
}

export function lookFits(look: ConversationLook): boolean {
  const ids: readonly string[] = look.sections.map((s) => s.id);
  return line(look.title) && line(look.subtitle) && look.sections.length <= LOOK_MAX_SECTIONS && new Set(ids).size === ids.length
    && look.sections.every((s) => line(s.id) && line(s.label)) && (look.section === null || ids.includes(look.section))
    && (look.add === null || (line(look.add.id) && line(look.add.label)));
}
