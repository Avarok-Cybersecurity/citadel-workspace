/**
 * A request waiting for a just-promoted leader's socket goes out the moment the socket is
 * registered, not at the next tick of a 50 ms poll; and still gives up when the window passes.
 *
 * Fake timers drive the real page timer: with no time advancing at all, only an announcement can
 * release the waiter, which is the property under test. leader-outbound-durability.test.ts covers
 * the same slot through the real handler, in real time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AwaitedSlot, SOCKET_READY_WINDOW_MS } from '../wait-for-socket';
import { PAGE_WINDOW_TIMER } from '@/lib/page-timer';

type Send = (message: Record<string, unknown>) => Promise<void>;
const send: Send = async (): Promise<void> => undefined;

describe('the socket slot', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('releases a waiter when the send function is registered, with no time passing', async () => {
    const slot: AwaitedSlot<Send> = new AwaitedSlot<Send>(SOCKET_READY_WINDOW_MS, PAGE_WINDOW_TIMER);
    let got: Send | null | 'waiting' = 'waiting';
    void slot.whenSet().then((s: Send | null) => { got = s; });
    await Promise.resolve();
    expect(got).toBe('waiting');
    slot.set(send);
    await Promise.resolve();
    expect(got).toBe(send);
  });

  it('answers at once when one is already registered', async () => {
    const slot: AwaitedSlot<Send> = new AwaitedSlot<Send>(SOCKET_READY_WINDOW_MS, PAGE_WINDOW_TIMER);
    slot.set(send);
    expect(await slot.whenSet()).toBe(send);
  });

  it('gives up when the window passes with nothing registered', async () => {
    const slot: AwaitedSlot<Send> = new AwaitedSlot<Send>(SOCKET_READY_WINDOW_MS, PAGE_WINDOW_TIMER);
    const waited: Promise<Send | null> = slot.whenSet();
    await vi.advanceTimersByTimeAsync(SOCKET_READY_WINDOW_MS - 1);
    slot.set(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waited).toBeNull();
  });
});
