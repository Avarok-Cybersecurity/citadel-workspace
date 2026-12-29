/** A line of an app's words with the time that ends it, if it has one: every time as the browser writes it. */
import { formatWhen } from '@/lib/format-time';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';
import type { ConversationLine } from '@/lib/citadel-apps/sdk/generated/ConversationLine';

export function saidLine({ text, at_ms }: ConversationLine): string {
  return at_ms === null ? visibleLine(text) : `${visibleLine(text)} ${formatWhen(at_ms)}`;
}
