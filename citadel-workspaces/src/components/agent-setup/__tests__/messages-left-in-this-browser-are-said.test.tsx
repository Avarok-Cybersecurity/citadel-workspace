/** The notice for messages that go out only from this browser, fed as the page's copies feed it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Toaster, toast } from 'sonner';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { unsentHere, type UnsentHere } from '@/lib/mobile-onboarding/unsent-apart';
import { UnsentApartNotice } from '../UnsentApartNotice';

const TEXT: string = 'This browser has messages from alice at acme.example that weren’t sent. To send them, quit Citadel Agent and sign in to alice in this browser. Your contacts may then see that your key changed.';

/** Sonner keeps a dismissed toast in the page while it leaves. */
const notices = (): HTMLElement[] => {
  act((): void => { vi.advanceTimersByTime(0); });
  return screen.queryAllByTestId('unsent-apart').filter((el: HTMLElement): boolean => el.closest('[data-removed="true"]') === null);
};
/** A new list each time, as each copy brings one. */
const told = (...cids: bigint[]): readonly UnsentHere[] => unsentHere(
  cids.map((cid: bigint) => ({ cid, server: 'acme.example', messages: 1 })), (cid: bigint): string | null => (cid === 7n ? 'alice' : null));

function mounted(): ValueStore<readonly UnsentHere[]> {
  const store: ValueStore<readonly UnsentHere[]> = createValueStore<readonly UnsentHere[]>('test', []);
  render(<><UnsentApartNotice unsent={store} /><Toaster /></>);
  return store;
}
const copy = (store: ValueStore<readonly UnsentHere[]>, ...cids: bigint[]): void => act((): void => store.set(told(...cids)));

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
afterEach(() => { act((): void => { toast.dismiss(); vi.advanceTimersByTime(1_000); }); vi.useRealTimers(); });

describe('messages left in this browser', () => {
  it('are said once over many copies, with the account and its workspace', () => {
    const store: ValueStore<readonly UnsentHere[]> = mounted();
    expect(notices()).toHaveLength(0);
    copy(store, 7n);
    copy(store, 7n);
    expect(notices().map((el: HTMLElement): string | null => el.textContent)).toEqual([TEXT]);
  });

  it('are said no more on this page once hidden, and those of another account are', () => {
    const store: ValueStore<readonly UnsentHere[]> = mounted();
    copy(store, 7n);
    expect(notices()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Hide this notice' }));
    copy(store, 7n);
    expect(notices()).toHaveLength(0);
    copy(store, 7n, 8n);
    expect(notices()).toHaveLength(1);
    expect(notices()[0].textContent).toContain('an account at acme.example');
  });

  it('go from the page once they were sent or deleted', () => {
    const store: ValueStore<readonly UnsentHere[]> = mounted();
    copy(store, 7n);
    expect(notices()).toHaveLength(1);
    copy(store);
    expect(notices()).toHaveLength(0);
  });
});
