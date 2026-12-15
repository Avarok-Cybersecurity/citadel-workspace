/**
 * The first screen's card holds "Allow access"'s place from its first frame only if Chrome's
 * permission is known by then: first-read.ts reads it before the first render, bounded so a browser
 * slow to answer cannot hold the page.
 *
 * Stand-in: the Permissions API (jsdom has none), answering at once or never.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLoopbackAccessFirst } from '../first-read';
import { ASK_START, loopbackAsk } from '../loopback-ask';

const answering = (state: PermissionState): Permissions => ({ query: async (): Promise<PermissionStatus> => Object.assign(new EventTarget(), { state }) as unknown as PermissionStatus }) as unknown as Permissions;
const silent: Permissions = { query: (): Promise<PermissionStatus> => new Promise<PermissionStatus>((): void => undefined) } as unknown as Permissions;

afterEach(() => { loopbackAsk.set(ASK_START); vi.useRealTimers(); });

describe('the permission, read before the first render', () => {
  it('is in the ask store when the wait ends', async () => {
    await readLoopbackAccessFirst(answering('prompt'), 'acme.avarok.net', 100);
    expect(loopbackAsk.get().access).toBe('prompt');
  });

  it('is not the permission on a loopback page, which reaches its agent through its own origin', async () => {
    await readLoopbackAccessFirst(answering('prompt'), 'localhost:5291', 100);
    expect(loopbackAsk.get().access).toBe('unknown');
  });

  it('does not hold the page past its bound when the browser never answers', async () => {
    vi.useFakeTimers();
    let done: boolean = false;
    void readLoopbackAccessFirst(silent, 'acme.avarok.net', 100).then((): void => { done = true; });
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(loopbackAsk.get().access).toBe('unknown');
  });
});
