/** The store between an app and the page: what the app shows, and what the person does with it. */
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { ConversationFace } from '../../sdk/generated/ConversationFace';
import type { ConversationRow } from '../../sdk/generated/ConversationRow';
import type { ConversationEvent } from '../../sdk/generated/ConversationEvent';
import { ConversationStore } from '../conversation-store';
import { card, row, view } from './conversation-fixtures';

function connected(): { store: ConversationStore; heard: ConversationEvent[] } {
  const store: ConversationStore = new ConversationStore();
  const heard: ConversationEvent[] = [];
  store.connect((e: ConversationEvent): void => { heard.push(e); });
  return { store, heard };
}

interface AppSide {
  shows: (face: ConversationFace) => void;
  puts: (...put: ConversationRow[]) => void;
  answers: (send: number, refused: string | null) => void;
  hides: () => void;
}

/** What the app does, for its effect alone. */
const app = (store: ConversationStore): AppSide => ({
  shows: (face: ConversationFace): void => { void store.port.ConversationShow({ face }); },
  puts: (...put: ConversationRow[]): void => { void store.port.ConversationRows({ put, gone: [] }); },
  answers: (send: number, refused: string | null): void => { void store.port.ConversationAnswer({ send, refused }); },
  hides: (): void => { void store.port.ConversationHide({}); },
});

describe('the conversation an app shows', () => {
  it('shows nothing until the app shows a face, and tells the page when it does', () => {
    const { store } = connected();
    const told: Mock = vi.fn();
    store.subscribe(told);
    expect(store.snapshot().face).toBeNull();
    expect(store.port.ConversationShow({ face: { card: card() } })).toEqual({ ok: null });
    expect(store.snapshot().face).toEqual({ card: card() });
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('refuses a face or rows past the bounds, and keeps what it showed', () => {
    const { store } = connected();
    app(store).shows({ view: view() });
    expect(store.port.ConversationShow({ face: { view: view({ audience: 'x'.repeat(513) }) } })).toEqual({ refused: { limit: 'conversation' } });
    expect(store.port.ConversationRows({ put: [row({ text: 'x'.repeat(8193) })], gone: [] })).toEqual({ refused: { limit: 'conversation' } });
    expect(store.snapshot()).toMatchObject({ face: { view: view() }, rows: [] });
  });

  it('keeps a text until the app takes it, and says why when it does not', () => {
    const { store, heard } = connected();
    store.setDraft('build is green');
    store.send(['dgx']);
    expect(heard).toEqual([{ send: { send: 1, to: ['dgx'], text: 'build is green' } }]);
    expect(store.snapshot()).toMatchObject({ draft: 'build is green', sending: 1 });
    store.send(['dgx']);
    expect(heard).toHaveLength(1);
    app(store).answers(1, 'dgx signed out.');
    expect(store.snapshot()).toMatchObject({ draft: 'build is green', sending: null, refused: 'dgx signed out.' });
    store.send(['dgx']);
    expect(store.snapshot().refused).toBeNull();
    app(store).answers(1, null);
    expect(store.snapshot().sending).toBe(2);
    app(store).answers(2, null);
    expect(store.snapshot()).toMatchObject({ draft: '', sending: null });
  });

  it('keeps what was typed after Send, when only the sent text was taken', () => {
    const { store } = connected();
    store.setDraft('one');
    store.send([]);
    store.setDraft('one, two');
    app(store).answers(1, null);
    expect(store.snapshot().draft).toBe('one, two');
  });

  it('passes an action on, with the field’s text where there is one', () => {
    const { store, heard } = connected();
    store.act('sign_in', null);
    store.act('enter', 'ABCD');
    expect(heard).toEqual([{ action: { id: 'sign_in', text: null } }, { action: { id: 'enter', text: 'ABCD' } }]);
  });

  it('forgets the rows and what was typed when the app hides it or ends (control: a card over a view keeps both)', () => {
    const { store, heard } = connected();
    app(store).shows({ view: view() });
    app(store).puts(row());
    store.setDraft('half');
    app(store).shows({ card: card() });
    expect(store.snapshot()).toMatchObject({ rows: [row()], draft: 'half' });
    app(store).hides();
    expect(store.snapshot()).toMatchObject({ face: null, rows: [], draft: '' });
    app(store).shows({ view: view() });
    store.end();
    store.act('late', null);
    expect(store.snapshot().face).toBeNull();
    expect(heard).toEqual([]);
  });
});
