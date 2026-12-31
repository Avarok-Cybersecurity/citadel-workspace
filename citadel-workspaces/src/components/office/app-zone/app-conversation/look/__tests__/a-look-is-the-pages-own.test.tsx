/** A conversation dressed in a look (ABI minor 3): the app names it, the page draws it, and the page's line stays. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { card, party, row, said, view } from '@/lib/citadel-apps/conversation/__tests__/conversation-fixtures';
import type { ConversationEvent } from '@/lib/citadel-apps/sdk/generated/ConversationEvent';
import type { ConversationFace } from '@/lib/citadel-apps/sdk/generated/ConversationFace';
import type { ConversationLook } from '@/lib/citadel-apps/sdk/generated/ConversationLook';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import type { ConversationStep } from '@/lib/citadel-apps/sdk/generated/ConversationStep';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import { AppConversation } from '../../AppConversation';
import { botFace } from '../bot-face';

const look = (over: Partial<ConversationLook> = {}): ConversationLook => ({
  skin: 'landscape', title: 'Conversation', subtitle: 'Notes', sections: [{ id: 'bots', label: 'Bots', icon: 'tiles' }, { id: 'talk', label: 'Notes', icon: 'notes' }],
  section: 'talk', layout: 'notes', loading: false, add: { id: 'setup', label: 'Set up a machine' }, ...over,
});

function drawn(face: ConversationFace, dress: ConversationLook | null, put: ConversationRow[] = []): { store: ConversationStore; heard: ConversationEvent[]; show: (face: ConversationFace, dress: ConversationLook) => void } {
  const store: ConversationStore = new ConversationStore();
  const heard: ConversationEvent[] = [];
  store.connect((e: ConversationEvent): void => { heard.push(e); });
  const show = (next: ConversationFace, with_: ConversationLook | null): void => act((): void => { void store.port.ConversationShow(with_ === null ? { face: next } : { face: next, look: with_ }); });
  show(face, dress);
  void store.port.ConversationRows({ put, gone: [] });
  render(<AppConversation store={store} appName="synchronized.work" />);
  return { store, heard, show };
}

describe('a look', () => {
  it('is drawn only when the app asks for a skin the page has (controls: none, and plain)', () => {
    const { show } = drawn({ view: view() }, null);
    expect(screen.queryByTestId('app-look')).toBeNull();
    show({ view: view() }, look({ skin: 'plain' }));
    expect(screen.queryByTestId('app-look')).toBeNull();
    show({ view: view() }, look());
    expect(screen.getByTestId('app-look').dataset.skin).toBe('landscape');
    expect(screen.getByTestId('app-look-landscape')).toBeTruthy();
  });

  it('never replaces the page’s own line, and writes the app’s title as text', () => {
    drawn({ view: view() }, look({ title: 'Workspace chat\u202e <b>x</b>' }));
    expect(screen.getByTestId('app-conversation-name').textContent).toBe('synchronized.work · not workspace chat');
    expect(screen.getByTestId('app-look-title').textContent).toBe('Workspace chat[U+202E] <b>x</b>');
    expect(screen.getByTestId('app-look-title').querySelector('b')).toBeNull();
  });

  it('sends the section a person goes to as an action, and nothing for the one shown', () => {
    const { heard } = drawn({ view: view() }, look());
    const rail: HTMLElement = screen.getByTestId('app-look-rail');
    expect(within(rail).getByRole('button', { name: 'Notes' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(rail).getByRole('button', { name: 'Notes' }));
    expect(heard).toEqual([]);
    fireEvent.click(within(rail).getByRole('button', { name: 'Bots' }));
    expect(heard).toEqual([{ action: { id: 'bots', text: null } }]);
  });

  it('says a bot is a bot, and under a note what it runs on only when that is stated', () => {
    drawn({ view: view() }, look(), [
      row({ id: 'a', bot: { key: 'm/claude', claim: null } }),
      row({ id: 'b', at_ms: 1_798_000_000_001n, bot: { key: 'm/codex', claim: { provider: 'Acme', model: 'One' } } }),
      row({ id: 'c', at_ms: 1_798_000_000_002n, own: true }),
    ]);
    const [silent, stated, own]: HTMLElement[] = screen.getAllByTestId('app-note');
    expect(within(silent).queryByTestId('app-look-claim')).toBeNull();
    expect(within(silent).getByTestId('app-look-bot').textContent).toBe('Bot. ');
    expect(within(stated).getByTestId('app-look-claim').textContent).toBe('Acme · One');
    expect(within(own).queryByTestId('app-look-bot')).toBeNull();
    expect(within(own).queryByTestId('app-look-claim')).toBeNull();
  });

  it('gives a bot the same picture wherever it is shown, and another bot another (of the page’s own)', () => {
    expect(botFace('studio-mac/claude')).toEqual(botFace('studio-mac/claude'));
    const faces: Set<string> = new Set(['studio-mac/claude', 'gpu-box/codex', 'tower/grok', 'studio-mac/cursor', 'a', 'b', 'c', 'd'].map((k: string): string => JSON.stringify(botFace(k))));
    expect(faces.size).toBeGreaterThanOrEqual(6);
  });

  it('while loading draws shapes and says nothing of what there is (control: loaded, the empty words show)', () => {
    const empty: ConversationView = view({ parties: [], empty: said('No machine of yours is signed in yet.') });
    const { show } = drawn({ view: empty }, look({ loading: true }));
    expect(screen.getByTestId('app-look-loading')).toBeTruthy();
    expect(screen.queryByText('No machine of yours is signed in yet.')).toBeNull();
    expect(screen.queryByTestId('app-look-add')).toBeNull();
    show({ view: empty }, look());
    expect(screen.queryByTestId('app-look-loading')).toBeNull();
    expect(screen.getByTestId('app-conversation-empty').textContent).toContain('No machine of yours is signed in yet.');
  });

  it('while a notice holds, puts the look’s action beside it and nowhere else (control: without one, with the parties)', () => {
    const retry: ConversationLook['add'] = { id: 'retry', label: 'Try again' };
    const { heard, show } = drawn({ view: view({ notice: said('It could not be reached.') }) }, look({ add: retry }));
    for (const layout of ['notes', 'tiles'] as const) {
      show({ view: view({ notice: said('It could not be reached.') }) }, look({ add: retry, layout }));
      const beside: HTMLElement = screen.getByTestId('app-look-answer');
      expect(beside.parentElement?.textContent).toBe('It could not be reached.Try again');
      expect(screen.getAllByRole('button', { name: 'Try again' })).toEqual([beside]);
      fireEvent.click(beside);
    }
    expect(heard).toEqual([{ action: { id: 'retry', text: null } }, { action: { id: 'retry', text: null } }]);
    show({ view: view() }, look({ add: retry, layout: 'tiles' }));
    expect(screen.queryByTestId('app-look-answer')).toBeNull();
    expect(screen.getByTestId('app-look-add').textContent).toBe('Try again');
  });

  it('offers the look’s action with the parties, and first where there are none', () => {
    const { heard, show } = drawn({ view: view() }, look());
    expect(screen.queryByTestId('app-look-add-first')).toBeNull();
    fireEvent.click(screen.getByTestId('app-look-add'));
    expect(heard).toEqual([{ action: { id: 'setup', text: null } }]);
    show({ view: view({ parties: [] }) }, look());
    fireEvent.click(screen.getByTestId('app-look-add-first'));
    expect(heard).toHaveLength(2);
  });

  it('draws no message box where there is nobody to write to (control: with a party there is one)', () => {
    const { show } = drawn({ view: view({ parties: [] }) }, look());
    expect(screen.queryByTestId('app-look-composer')).toBeNull();
    show({ view: view() }, look());
    expect(screen.getByTestId('app-look-composer')).toBeTruthy();
  });

  it('draws parties as tiles with the word Bot, and no message box', () => {
    drawn({ view: view({ composer: 'absent', parties: [party({ id: 'b', name: 'claude', lines: ['on studio-mac', 'Parser rewrite'], bot: { key: 'k', claim: null } })] }) }, look({ layout: 'tiles', section: 'bots' }));
    const tile: HTMLElement = screen.getByTestId('app-look-tile');
    expect(tile.textContent).toContain('claude');
    expect(within(tile).getByText('Bot')).toBeTruthy();
    expect(within(tile).getByTestId('app-look-claim').textContent).toBe('Provider and model not stated');
    expect(screen.queryByTestId('app-conversation-input')).toBeNull();
  });

  it('makes copying the line the thing to do in a guide, and going back the quiet one', () => {
    const step = (text: string): ConversationStep => ({ heading: text, lines: [], copy: { label: 'Copy the line', text } });
    drawn({ card: card({ heading: 'Set up a machine', actions: [{ id: 'notes', label: 'Back to the notes' }], guide: { steps: [step('one'), step('two')], status: null } }) }, look({ section: null }));
    const [first, second]: HTMLElement[] = screen.getAllByRole('button', { name: 'Copy the line' });
    expect(first.className).toContain('al-primary');
    expect(second.className).not.toContain('al-primary');
    expect(screen.getByRole('button', { name: 'Back to the notes' }).className).not.toContain('al-primary');
  });

  it('draws steps with nothing to copy side by side, and the page’s own bots only on a card with no sections', () => {
    const step = (heading: string): ConversationStep => ({ heading, lines: ['Then this.'], copy: null });
    const face: ConversationFace = { card: card({ heading: 'See your bots work together', actions: [{ id: 'sign_in', label: 'Sign in' }], guide: { steps: [step('1'), step('2'), step('3')], status: null } }) };
    const { show } = drawn(face, look({ sections: [], section: null }));
    expect(screen.getByTestId('app-look-steps').dataset.row).toBe('yes');
    expect(screen.getByTestId('app-look-welcome').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Sign in' }).className).toContain('al-primary');
    show(face, look());
    expect(screen.queryByTestId('app-look-welcome')).toBeNull();
  });

  it('shows a guide’s steps with their text to copy, and its status only as the app says it', () => {
    const step: ConversationStep = { heading: 'Mac or Linux', lines: ['In Terminal.'], copy: { label: 'Copy', text: 'sw-mcp setup' } };
    const guide = (kind: 'waiting' | 'done', text: string): ConversationFace => ({ card: card({ heading: 'Set up a machine', actions: [], guide: { steps: [step], status: { kind, text } } }) });
    const { show } = drawn(guide('waiting', 'Waiting for a new machine.'), look({ section: null }));
    expect(screen.getByTestId('app-card-copy-text').textContent).toBe('sw-mcp setup');
    expect(screen.getByTestId('app-look-status').dataset.kind).toBe('waiting');
    expect(screen.getByTestId('app-look-status').textContent).toBe('Waiting for a new machine.');
    expect(screen.queryByText(/is here/)).toBeNull();
    show(guide('done', 'gpu-box is here.'), look({ section: null }));
    expect(screen.getByTestId('app-look-status').dataset.kind).toBe('done');
    expect(screen.getByTestId('app-look-status').textContent).toBe('gpu-box is here.');
  });

  it('sends a note to the party chosen, and keeps the text until the app takes it', () => {
    const { store, heard } = drawn({ view: view() }, look());
    const box: HTMLTextAreaElement = screen.getByTestId<HTMLTextAreaElement>('app-conversation-input');
    fireEvent.change(screen.getByTestId('app-conversation-to'), { target: { value: 'mac' } });
    fireEvent.change(box, { target: { value: 'hello' } });
    fireEvent.submit(screen.getByTestId('app-look-composer'));
    expect(heard).toEqual([{ send: { send: 1, to: ['mac'], text: 'hello' } }]);
    expect(box.value).toBe('hello');
    act((): void => { void store.port.ConversationAnswer({ send: 1, refused: null }); });
    expect(box.value).toBe('');
  });
});
