/**
 * Compute Pool step 7 read "in the pool again" as FAIL in a run where B was in the pool (UI run
 * 49047199605: "[B] member pool_a is here"). B's answer, given in its second window, started B's
 * zone at once, and the group channel opened before the spec took its mark, which it took after
 * that answer. `joinedDuring` takes the mark before the act, so a join the act itself causes counts.
 *
 * The page is a double of the one Playwright surface the wire watch reads: a socket whose frames
 * the test sends.
 */
import { describe, it, expect } from 'vitest';
import type { Page } from 'playwright';
import { joinedDuring, watchGroupWire, type GroupWire } from '../apps-zone.js';

type FrameListener = (frame: { payload: string }) => void;

function pageWithSocket(): { page: Page; receive: (payload: string) => void } {
  const received: FrameListener[] = [];
  const socket = { on: (event: string, listener: FrameListener): void => { if (event === 'framereceived') received.push(listener); } };
  const page = { on: (event: string, listener: (ws: typeof socket) => void): void => { if (event === 'websocket') listener(socket); } };
  return { page: page as unknown as Page, receive: (payload: string): void => { for (const l of received) l({ payload }); } };
}

const channelOpened = (cid: string): string => `{"GroupChannelCreateSuccess":{"cid":${cid},"request_id":"r"}}`;

describe('a join caused by the act being watched', () => {
  it('counts when the channel opens during the act', async () => {
    const { page, receive } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    const seen: boolean = await joinedDuring(groups, '42', async (): Promise<void> => { receive(channelOpened('42')); }, 50);
    expect(seen, 'a join during the answer was missed').toBe(true);
  });

  it('counts when the channel opens after the act, within the time allowed', async () => {
    const { page, receive } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    const pending: Promise<boolean> = joinedDuring(groups, '42', async (): Promise<void> => undefined, 200);
    setTimeout((): void => receive(channelOpened('42')), 10);
    expect(await pending).toBe(true);
  });

  it('does not count a channel opened before the act, nor another session\'s', async () => {
    const { page, receive } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    receive(channelOpened('42'));
    expect(await joinedDuring(groups, '42', async (): Promise<void> => { receive(channelOpened('7')); }, 30)).toBe(false);
  });
});
