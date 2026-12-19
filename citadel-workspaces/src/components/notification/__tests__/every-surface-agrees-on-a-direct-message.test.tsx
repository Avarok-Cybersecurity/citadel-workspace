/**
 * The bell, the tab title and the Active Sessions badge show one number for a session, and it is
 * the number of its unread notices as their messages make them; the sidebar row shows the agent's
 * count for the conversation. Each transition below moves all of them together.
 *
 * Controls (each fails a case here, run by hand and reverted):
 *  - a counter of the bell's own (NotificationCenter counting 'notification' events and zeroing on
 *    open): "read elsewhere" fails, the bell stays at 1 while the title shows 0;
 *  - the agent's notice raised without the recipient (`notifyArrived` dropping `m.recipient_cid`):
 *    "another session's message" fails, this session's bell shows the other's message.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { connectionManager } from '@/lib/connection';
import type { CurrentConnectionInfo } from '@/lib/connection/types';
import { notificationService } from '@/lib/notification-service';
import { allShow, clearNotices, navbarCount, peerWorld, renderSurfaces, surfaces, type PeerWorld } from './unread-world';

const OWN: bigint = 4242n;
const OTHER: bigint = 5353n;
const BOB: bigint = 77n;
let session: bigint = OWN;
const worlds: PeerWorld[] = [];

function world(own: bigint): PeerWorld {
  const made: PeerWorld = peerWorld(own, BOB);
  worlds.push(made);
  return made;
}

beforeEach(() => {
  session = OWN;
  vi.spyOn(connectionManager, 'getConnectionInfo').mockImplementation((): CurrentConnectionInfo => ({ cid: session }));
});

afterEach(() => {
  for (const made of worlds.splice(0)) made.stop();
  clearNotices();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a direct message, on every surface', () => {
  it('a new message shows 1 everywhere', async () => {
    const own: PeerWorld = world(OWN);
    renderSurfaces();
    await act(() => own.arrives('m1', 1));
    expect(surfaces(OWN)).toEqual(allShow(1));
    expect(own.sidebarCount()).toBe(1);
  });

  it('read here: the agent marks it read and every surface shows 0', async () => {
    const own: PeerWorld = world(OWN);
    renderSurfaces();
    await act(() => own.arrives('m1', 1));
    await act(() => own.readByAgent(['m1']));
    expect(surfaces(OWN)).toEqual(allShow(0));
    expect(own.sidebarCount()).toBe(0);
  });

  it('read elsewhere: another window of this agent read it, and this one follows without a click', async () => {
    const own: PeerWorld = world(OWN);
    renderSurfaces();
    await act(async () => { await own.arrives('m1', 1); await own.arrives('m2', 2); });
    expect(surfaces(OWN)).toEqual(allShow(2));
    // Only the agent's announcement reaches this window; nothing here asked for the read.
    await act(() => own.readByAgent(['m2', 'm1']));
    expect(surfaces(OWN)).toEqual(allShow(0));
  });

  it('a message after a read rings again for that message only', async () => {
    const own: PeerWorld = world(OWN);
    renderSurfaces();
    await act(() => own.arrives('m1', 1));
    await act(() => own.readByAgent(['m1']));
    await act(() => own.arrives('m2', 1));
    expect(surfaces(OWN)).toEqual(allShow(1));
  });

  it('dismissed: the notice is gone from every notice surface, the message is still unread', async () => {
    const own: PeerWorld = world(OWN);
    renderSurfaces();
    await act(() => own.arrives('m1', 1));
    act(() => { for (const n of notificationService.getNotifications()) notificationService.removeNotification(n.id); });
    expect(surfaces(OWN)).toEqual(allShow(0));
    expect(own.sidebarCount()).toBe(1);
  });

  it('conversation cleared: nothing is left to read', async () => {
    const own: PeerWorld = world(OWN);
    renderSurfaces();
    await act(() => own.arrives('m1', 1));
    await act(() => own.clearedByAgent());
    expect(surfaces(OWN)).toEqual(allShow(0));
  });

  it("another session's message is that session's: not on this tab's bell or title", async () => {
    world(OWN);
    const other: PeerWorld = world(OTHER);
    renderSurfaces();
    await act(() => other.arrives('x1', 1));
    expect(surfaces(OWN)).toEqual(allShow(0));
    expect(navbarCount(OTHER)).toBe(1);
  });

  it('switching this tab to the other session shows its count, and its read clears it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world(OWN);
    const other: PeerWorld = world(OTHER);
    renderSurfaces();
    await act(() => other.arrives('x1', 1));
    session = OTHER;
    act(() => { vi.advanceTimersByTime(2000); });
    expect(surfaces(OTHER)).toEqual(allShow(1));
    await act(() => other.readByAgent(['x1']));
    expect(surfaces(OTHER)).toEqual(allShow(0));
  });
});
