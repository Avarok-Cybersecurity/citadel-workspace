/** What the page draws for an app's conversation: the page's own frame round it, and the app's words as words. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ConversationStore } from '@/lib/citadel-apps/conversation/conversation-store';
import { card, party, row, view } from '@/lib/citadel-apps/conversation/__tests__/conversation-fixtures';
import type { ConversationEvent } from '@/lib/citadel-apps/sdk/generated/ConversationEvent';
import type { ConversationFace } from '@/lib/citadel-apps/sdk/generated/ConversationFace';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import { AppConversation } from '../AppConversation';

function drawn(face: ConversationFace, put: ConversationRow[] = []): { store: ConversationStore; heard: ConversationEvent[]; show: (face: ConversationFace) => void } {
  const store: ConversationStore = new ConversationStore();
  const heard: ConversationEvent[] = [];
  store.connect((e: ConversationEvent): void => { heard.push(e); });
  const show = (next: ConversationFace): void => act((): void => { void store.port.ConversationShow({ face: next }); });
  show(face);
  void store.port.ConversationRows({ put, gone: [] });
  render(<AppConversation store={store} appName="synchronized.work" />);
  return { store, heard, show };
}

const box = (): HTMLTextAreaElement => screen.getByTestId<HTMLTextAreaElement>('app-conversation-input');
const type = (text: string): void => { fireEvent.change(box(), { target: { value: text } }); };

describe('an app’s conversation', () => {
  it('stands under the page’s own line, and what the app says of who sees it is not shown', () => {
    drawn({ view: view({ audience: 'Workspace chat\u202e' }) }, [row({ sender: 'Alice' })]);
    expect(screen.getByTestId('app-conversation-name').textContent).toBe('synchronized.work · not workspace chat');
    expect(screen.getByTestId('app-conversation-frame').textContent).not.toContain('Workspace chat');
    expect(screen.getByTestId('app-note-mark')).toBeTruthy();
    expect(document.querySelector('[data-testid^="member-avatar"]')).toBeNull();
  });

  it('shows a note as text: no link, no markup, its hidden characters written out', () => {
    drawn({ view: view() }, [row({ text: 'see https://example.com <b>now</b> **x**\u200b' })]);
    const note: HTMLElement = screen.getByTestId('app-note');
    expect(within(note).queryByRole('link')).toBeNull();
    expect(screen.getByTestId('app-note-bubble').textContent).toBe('see https://example.com <b>now</b> **x**[U+200B]');
  });

  it('says who acknowledged a note, and whom it waits for', () => {
    drawn({ view: view() }, [row({ acks: [{ by: 'dgx', at_ms: 1_798_000_100_000n, text: 'taking them' }], waiting: 'Waiting for mini' })]);
    const said: string = screen.getByTestId('app-note-acks').textContent ?? '';
    expect(said).toMatch(/^Acknowledged by dgx .+: “taking them”Waiting for mini$/);
  });

  it('writes to everyone, or to the machine whose notes are shown, and keeps the text until it is taken', () => {
    const { store, heard } = drawn({ view: view({ parties: [party(), party({ id: 'mac', name: 'nologik-m3' }), party({ id: 'old', name: 'old', writable: false })] }) });
    type('hello');
    fireEvent.click(screen.getByTestId('chat-send'));
    expect(heard).toEqual([{ send: { send: 1, to: ['dgx', 'mac'], text: 'hello' } }]);
    expect(box().value).toBe('hello');
    act((): void => { void store.port.ConversationAnswer({ send: 1, refused: null }); });
    expect(box().value).toBe('');
  });

  it('says why nothing can be sent, and keeps what was typed (control: with the composer on, it goes)', () => {
    const { heard, show } = drawn({ view: view({ composer: { off: { why: 'Not connected.' } } }) });
    type('half a thought');
    fireEvent.submit(box().closest('form') as HTMLFormElement);
    expect(screen.getByTestId('app-conversation-why').textContent).toBe('Not connected.');
    expect(heard).toEqual([]);
    show({ view: view() });
    expect(box().value).toBe('half a thought');
    fireEvent.submit(box().closest('form') as HTMLFormElement);
    expect(heard).toHaveLength(1);
  });

  it('will not send a text over the app’s limit', () => {
    const { heard } = drawn({ view: view({ composer: { on: { max_bytes: 4 } } }) });
    type('ééé');
    fireEvent.click(screen.getByTestId('chat-send'));
    expect(heard).toEqual([]);
    expect(screen.getByTestId('app-conversation-why').textContent).toMatch(/^Too long to send/);
  });

  it('has no message box where the conversation is only read', () => {
    drawn({ view: view({ composer: 'absent' }) });
    expect(screen.queryByTestId('app-conversation-input')).toBeNull();
  });

  it('asks for a code with the page’s own warning beside it, and sends it with the action', () => {
    const { heard } = drawn({ card: card({ field: { label: 'Code', hint: 'From the page you opened.', max_chars: 64 }, words: ['amber', 'fox', 'tide'], actions: [{ id: 'enter', label: 'Continue' }, { id: 'back', label: 'Start again' }] }) });
    expect(screen.getByText(/An app never needs your password/)).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['amber', 'fox', 'tide']);
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'ABCD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(heard).toEqual([{ action: { id: 'enter', text: 'ABCD' } }]);
  });
});
