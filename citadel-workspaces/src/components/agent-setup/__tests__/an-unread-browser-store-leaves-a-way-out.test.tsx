/**
 * The notice a page shows when what the browser's own agent did last cannot be read, over the real
 * state the page's opening writes. Only the attempt it asks for is a stand-in.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { BrowserStoreUnreadError, createUnreadBrowserStore, type ChoiceMemory, type UnreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { UnreadBrowserStoreNotice } from '../UnreadBrowserStoreNotice';

const COPY: typeof AGENT_SETUP_COPY.unreadBrowserStore = AGENT_SETUP_COPY.unreadBrowserStore;
function tabMemory(): ChoiceMemory {
  let chosen: boolean = false;
  return { read: (): boolean => chosen, write: (next: boolean): void => { chosen = next; } };
}
const ended = (store: UnreadBrowserStore, error: unknown): void => act((): void => store.attemptEnded(error));
const unread = (store: UnreadBrowserStore): void => ended(store, new BrowserStoreUnreadError(new Error('no worker')));
const button = (name: string): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name });

function shown(): { store: UnreadBrowserStore; reconnect: Mock<() => Promise<void>> } {
  const store: UnreadBrowserStore = createUnreadBrowserStore(tabMemory());
  const reconnect: Mock<() => Promise<void>> = vi.fn<() => Promise<void>>(async (): Promise<void> => undefined);
  render(<UnreadBrowserStoreNotice store={store} reconnect={reconnect} />);
  return { store, reconnect };
}

describe('what this browser saved cannot be read', () => {
  it('is said after a second attempt in a row, and not once one opens or ends another way', () => {
    const { store } = shown();
    unread(store);
    expect(screen.queryByTestId('browser-store-unread')).toBeNull();
    unread(store);
    expect(screen.getByRole('alert').textContent).toContain(COPY.heading);
    expect(screen.getByTestId('browser-store-unread').textContent).toContain(COPY.goOn);
    // That agent keeps no sign-in of its own: one that started anew has none to go on with.
    expect(COPY.goOn).toMatch(/sign in again/);
    ended(store, new Error('the agent does not answer'));
    expect(screen.queryByTestId('browser-store-unread')).toBeNull();
    unread(store);
    expect(screen.queryByTestId('browser-store-unread')).toBeNull();
  });

  it('tries again without giving anything up', async () => {
    const { store, reconnect } = shown();
    unread(store); unread(store);
    const first: HTMLElement | undefined = screen.getAllByRole('button')[0];
    expect(first?.textContent).toBe('Try again');
    await act(async (): Promise<void> => { fireEvent.click(button('Try again')); });
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(store.goesOnWithoutIt()).toBe(false);
  });

  it('goes on with the installed agent when that is chosen', () => {
    const { store, reconnect } = shown();
    unread(store); unread(store);
    expect(store.goesOnWithoutIt()).toBe(false);
    fireEvent.click(button(COPY.goOnButton));
    expect(store.goesOnWithoutIt()).toBe(true);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(button(COPY.goOnButton).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(COPY.connecting);
    unread(store);
    expect(button(COPY.goOnButton).disabled).toBe(false);
    ended(store, null);
    expect(screen.queryByTestId('browser-store-unread')).toBeNull();
  });

  it('keeps the choice over a page load, as the one that signs in again, until the store opens', () => {
    const memory: ChoiceMemory = tabMemory();
    createUnreadBrowserStore(memory).goOnWithoutIt();
    const loadedAgain: UnreadBrowserStore = createUnreadBrowserStore(memory);
    expect(loadedAgain.goesOnWithoutIt()).toBe(true);
    // What the browser's agent does from here on is new, and losing that is for the person to choose again.
    loadedAgain.storeOpened();
    expect(loadedAgain.goesOnWithoutIt()).toBe(false);
    expect(createUnreadBrowserStore(memory).goesOnWithoutIt()).toBe(false);
  });
});
