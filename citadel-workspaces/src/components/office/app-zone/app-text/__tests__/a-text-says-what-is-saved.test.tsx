/** The field an app shows, over the real store: what it says of the text, what it asks, and what it lets the keyboard do. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { TextEvent } from '@/lib/citadel-apps/sdk/generated/TextEvent';
import type { TextShow } from '@/lib/citadel-apps/sdk/generated/TextShow';
import { TextStore } from '@/lib/citadel-apps/text/text-store';
import AppText from '../AppText';

// jsdom has no layout, so nothing is ever sized.
beforeAll((): void => { vi.stubGlobal('ResizeObserver', class { observe(): void { return undefined; } disconnect(): void { return undefined; } }); });

const SHOW: TextShow = { label: 'Text of a.txt', text: 'one two two', placeholder: 'Write here', read_only: null, max_bytes: 100, keep: null, only_at: null };

async function shown(within: 'alone' | 'card', over: Partial<TextShow> = {}): Promise<{ store: TextStore; heard: TextEvent[] }> {
  const heard: TextEvent[] = [];
  const store: TextStore = new TextStore('a', { now: (): number => 0, after: (): (() => void) => (): void => undefined }, (): void => undefined);
  store.connect((e: TextEvent): void => { heard.push(e); }, null);
  await store.port.TextShow({ ...SHOW, ...over });
  render(<AppText store={store} within={within} />);
  return { store, heard };
}
const field = (): HTMLTextAreaElement => screen.getByRole('textbox', { name: 'Text of a.txt' });

describe('a text an app shows', () => {
  it('says Saving from the first letter, and Saved only when the app says so', async () => {
    const { store } = await shown('alone');
    expect(screen.getByTestId('app-text-state')).toHaveTextContent('Saved');
    fireEvent.input(field(), { target: { value: 'one' } });
    expect(screen.getByTestId('app-text-state')).toHaveTextContent('Saving…');
    act((): void => { void store.port.TextMark({ state: { saved: { revision: 1, base: 'v2' } } }); });
    expect(screen.getByTestId('app-text-state')).toHaveTextContent('Saving…');
    act((): void => { void store.port.TextMark({ state: { saved: { revision: 2, base: 'v2' } } }); });
    expect(screen.getByTestId('app-text-state')).toHaveTextContent('Saved');
  });
  it.each(['alone', 'card'] as const)('says aloud why it is not saved, with what can be done (%s)', async (within: 'alone' | 'card') => {
    const { store, heard } = await shown(within);
    act((): void => { void store.port.TextMark({ state: { unsaved: { why: 'The server did not take it.', actions: [{ id: 'again', label: 'Try again' }] } } }); });
    expect(screen.getByRole('status')).toHaveTextContent('Not saved. The server did not take it.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(heard).toEqual([{ action: { id: 'again' } }]);
  });
  it('says a text is too long, and keeps every letter of it', async () => {
    const { store } = await shown('alone', { max_bytes: 12 });
    fireEvent.input(field(), { target: { value: 'a text that is longer' } });
    act((): void => { void store.port.TextRead({}); });
    expect(screen.getByRole('status')).toHaveTextContent(/Not saved.*over/);
    expect(field().value).toBe('a text that is longer');
  });
  it('finds a word, goes round, and gives the keyboard back to the text', async () => {
    await shown('alone');
    fireEvent.keyDown(field(), { key: 'f', ctrlKey: true });
    fireEvent.change(screen.getByRole('textbox', { name: 'Find in this text' }), { target: { value: 'TWO' } });
    expect(screen.getByRole('search')).toHaveTextContent('1 of 2');
    fireEvent.click(screen.getByRole('button', { name: 'The next one' }));
    expect(screen.getByRole('search')).toHaveTextContent('2 of 2');
    expect([field().selectionStart, field().selectionEnd]).toEqual([8, 11]);
    fireEvent.click(screen.getByRole('button', { name: 'The next one' }));
    expect(screen.getByRole('search')).toHaveTextContent('1 of 2');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find in this text' }), { key: 'Escape' });
    expect(screen.queryByRole('search')).toBeNull();
    expect(field()).toHaveFocus();
  });
  it('takes nothing in a text that can only be read, and says so', async () => {
    await shown('alone', { read_only: 'This file is too large to edit here.' });
    expect(field().readOnly).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('This file is too large to edit here.');
    expect(screen.queryByTestId('app-text-state')).toBeNull();
  });
});
