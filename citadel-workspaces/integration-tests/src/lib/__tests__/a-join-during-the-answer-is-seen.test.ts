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
const founded = (cid: string): string => `{"GroupCreateSuccess":{"cid":${cid},"group_key":{"cid":${cid},"mgid":1},"request_id":"r"}}`;
const heard = (cid: string): string => `{"GroupMessageNotification":{"cid":${cid},"message":[1],"sender":9}}`;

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

/**
 * The second time round B's zone started first (UI run on 584949a6a: "[B] serve: Ungranted" at
 * 05:07:00.6, A's at 05:07:01.4), so B founded the new install's group. The agent answers a founder
 * with `GroupCreateSuccess`; `GroupChannelCreateSuccess` goes only to a session the SDK opened a
 * channel for (a joiner admitted, responses/group_channel_created.rs). A founder is in the pool once
 * another member is heard in it: founding alone may still lose the topic's claim and be left.
 */
describe('a founder of the group is in the pool', () => {
  it('counts a group founded during the act once another member is heard in it', async () => {
    const { page, receive } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    const pending: Promise<boolean> = joinedDuring(groups, '42', async (): Promise<void> => { receive(founded('42')); }, 200);
    setTimeout((): void => receive(heard('42')), 10);
    expect(await pending, 'a founder heard by its group was missed').toBe(true);
  });

  it('does not count a founded group nobody is heard in', async () => {
    const { page, receive } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    expect(await joinedDuring(groups, '42', async (): Promise<void> => { receive(founded('42')); }, 30)).toBe(false);
  });

  it('does not count a member heard without a group founded or joined', async () => {
    const { page, receive } = pageWithSocket();
    const groups: GroupWire = watchGroupWire(page);
    expect(await joinedDuring(groups, '42', async (): Promise<void> => { receive(founded('7')); receive(heard('42')); }, 30)).toBe(false);
  });
});
