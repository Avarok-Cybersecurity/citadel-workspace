/** A conversation's look (ABI minor 3): what the page takes of it, and what an older app's call becomes. */
import { describe, expect, it } from 'vitest';
import { CONVERSATION_MAX_ENTRIES, CONVERSATION_MAX_LINE_CHARS } from '../../sdk/generated/AbiConstants';
import type { ConversationFace } from '../../sdk/generated/ConversationFace';
import type { ConversationLook } from '../../sdk/generated/ConversationLook';
import type { ConversationStep } from '../../sdk/generated/ConversationStep';
import { conversationShow } from '../../host/conversation-schemas';
import { LOOK_MAX_SECTIONS, lookFits } from '../conversation-look-rules';
import { faceFits, rowsAfter } from '../conversation-rules';
import { ConversationStore } from '../conversation-store';
import { card, party, row, view } from './conversation-fixtures';

const look = (over: Partial<ConversationLook> = {}): ConversationLook => ({
  skin: 'landscape', title: 'Conversation', subtitle: 'Notes', sections: [{ id: 'bots', label: 'Bots', icon: 'tiles' }, { id: 'talk', label: 'Conversation', icon: 'notes' }],
  section: 'talk', layout: 'notes', loading: false, add: { id: 'setup', label: 'Set up a machine' }, ...over,
});
const long: string = 'x'.repeat(CONVERSATION_MAX_LINE_CHARS + 1);

describe('a look', () => {
  it('is taken at its bounds and refused over them', () => {
    expect(lookFits(look())).toBe(true);
    expect(lookFits(look({ title: long }))).toBe(false);
    expect(lookFits(look({ subtitle: long }))).toBe(false);
    expect(lookFits(look({ add: { id: 'setup', label: long } }))).toBe(false);
    const sections = (n: number): ConversationLook['sections'] => Array.from({ length: n }, (_, i: number) => ({ id: `s${i}`, label: 'S', icon: 'tree' as const }));
    expect(lookFits(look({ sections: sections(LOOK_MAX_SECTIONS), section: null }))).toBe(true);
    expect(lookFits(look({ sections: sections(LOOK_MAX_SECTIONS + 1), section: null }))).toBe(false);
  });

  it('is refused when two sections share an id, or the one shown is none of them', () => {
    expect(lookFits(look({ sections: [{ id: 'a', label: 'A', icon: 'tree' }, { id: 'a', label: 'B', icon: 'bell' }], section: 'a' }))).toBe(false);
    expect(lookFits(look({ section: 'elsewhere' }))).toBe(false);
  });

  it('holds a bot and a guide to the bounds of every other line', () => {
    expect(faceFits({ view: view({ parties: [party({ bot: { key: 'k', claim: { provider: 'P', model: 'M' } } })] }) })).toBe(true);
    expect(faceFits({ view: view({ parties: [party({ bot: { key: long, claim: null } })] }) })).toBe(false);
    expect(faceFits({ view: view({ parties: [party({ bot: { key: 'k', claim: { provider: long, model: 'M' } } })] }) })).toBe(false);
    expect(rowsAfter([], { put: [row({ bot: { key: 'k', claim: { provider: 'P', model: long } } })], gone: [] })).toBeNull();
    const step: ConversationStep = { heading: 'Mac', lines: ['One line'], copy: { label: 'Copy', text: 'sw-mcp setup' } };
    expect(faceFits({ card: card({ guide: { steps: [step], status: { kind: 'waiting', text: 'Waiting' } } }) })).toBe(true);
    expect(faceFits({ card: card({ guide: { steps: [{ ...step, heading: long }], status: null } }) })).toBe(false);
    expect(faceFits({ card: card({ guide: { steps: [], status: { kind: 'late', text: long } } }) })).toBe(false);
    expect(faceFits({ card: card({ guide: { steps: Array.from({ length: CONVERSATION_MAX_ENTRIES + 1 }, () => step), status: null } }) })).toBe(false);
  });
});

describe('the store', () => {
  it('shows a call without a look plain, as an app of minor 2 sends it', () => {
    const old: unknown = { face: { card: { heading: 'h', lines: [], copy: null, words: [], field: null, error: null, busy: false, actions: [] } } };
    const parsed: ReturnType<typeof conversationShow> = conversationShow(old);
    expect(parsed).not.toBeNull();
    const store: ConversationStore = new ConversationStore();
    expect(store.port.ConversationShow(parsed!.v)).toEqual({ ok: null });
    expect(store.snapshot().look).toBeNull();
  });

  it('keeps the look of the last show, and refuses a show whose look does not fit, whole', () => {
    const store: ConversationStore = new ConversationStore();
    expect(store.port.ConversationShow({ face: { card: card() }, look: look() })).toEqual({ ok: null });
    expect(store.snapshot().look?.title).toBe('Conversation');
    expect(store.port.ConversationShow({ face: { card: card({ heading: 'Next' }) }, look: look({ title: long }) })).toEqual({ refused: { limit: 'conversation' } });
    expect(store.snapshot().look?.title).toBe('Conversation');
    expect(store.port.ConversationShow({ face: { card: card({ heading: 'Plain' }) } })).toEqual({ ok: null });
    expect(store.snapshot().look).toBeNull();
  });

  it('refuses a schema a look does not have (control: the same call with a known skin is taken)', () => {
    const face: ConversationFace = { card: { heading: 'h', lines: [], copy: null, words: [], field: null, error: null, busy: false, actions: [] } };
    expect(conversationShow({ face, look: look() })).not.toBeNull();
    expect(conversationShow({ face, look: { ...look(), skin: 'neon' } })).toBeNull();
    expect(conversationShow({ face, look: { ...look(), sections: [{ id: 'a', label: 'A', icon: 'https://evil.example/x.svg' }] } })).toBeNull();
  });
});
