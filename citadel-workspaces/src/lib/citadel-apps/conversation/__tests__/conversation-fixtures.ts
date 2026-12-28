/** TEST HELPER: one of each thing an app may show, with the parts a test is about replaced. */
import type { ConversationCard } from '../../sdk/generated/ConversationCard';
import type { ConversationLine } from '../../sdk/generated/ConversationLine';
import type { ConversationParty } from '../../sdk/generated/ConversationParty';
import type { ConversationRow } from '../../sdk/generated/ConversationRow';
import type { ConversationView } from '../../sdk/generated/ConversationView';

export const said = (text: string, at_ms: bigint | null = null): ConversationLine => ({ text, at_ms });
export const row = (over: Partial<ConversationRow> = {}): ConversationRow => ({
  id: 'r1', from: 'mac', sender: 'nologik-m3', own: false, to: ['dgx'], to_label: 'dgx', at_ms: 1_798_000_000_000n, text: 'hello', waiting: null, acks: [], ...over,
});
export const party = (over: Partial<ConversationParty> = {}): ConversationParty => ({ id: 'dgx', name: 'dgx', state: said('online'), lines: [], group: null, writable: true, ...over });
export const view = (over: Partial<ConversationView> = {}): ConversationView => ({
  notice: null, audience: 'Only you see this.', empty: said('No notes yet.'), parties: [party(), party({ id: 'mac', name: 'nologik-m3' })], everyone: 'Every machine',
  composer: { on: { max_bytes: 4096 } }, asides: [], actions: [], ...over,
});
export const card = (over: Partial<ConversationCard> = {}): ConversationCard => ({
  heading: 'See your machines talk', lines: [], copy: null, words: [], field: null, error: null, busy: false, actions: [{ id: 'sign_in', label: 'Sign in' }], ...over,
});
