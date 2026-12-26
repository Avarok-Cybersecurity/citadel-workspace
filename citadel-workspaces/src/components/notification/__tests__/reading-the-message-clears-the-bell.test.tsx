/**
 * Owner report (0.15.30): "When I read a message that had a corresponding notification ... the
 * notification bell on the top right corner continues to show a red 1 until I click it."
 *
 * The notice kept a read flag of its own. The chat pane set it only when the conversation's layout
 * came to the front (use-chat-pane's dock effect), and the read that actually happens when the
 * window comes back to an open conversation (the read gate, through the agent) never touched it.
 * Reading the message is now the only thing that reads its notice: the agent's `mark_read`, heard
 * as `Updated` and `MetadataChanged`, takes the bell to 0 without the bell being opened.
 *
 * Control: make the service ignore the sources (`getNotifications` returning the stored flags)
 * and the second case fails with the bell still at 1.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { connectionManager } from '@/lib/connection';
import type { CurrentConnectionInfo } from '@/lib/connection/types';
import { bellCount, clearNotices, peerWorld, renderSurfaces, titleCount, type PeerWorld } from './unread-world';

const OWN: bigint = 4242n;
const BOB: bigint = 77n;
let world: PeerWorld;

beforeEach(() => {
  vi.spyOn(connectionManager, 'getConnectionInfo').mockImplementation((): CurrentConnectionInfo => ({ cid: OWN }));
  world = peerWorld(OWN, BOB);
});

afterEach(() => {
  world.stop();
  clearNotices();
  vi.restoreAllMocks();
});

describe('reading a message reads its notification', () => {
  it('rings the bell for a message that arrived while the window was behind', async () => {
    renderSurfaces();
    await act(() => world.arrives('m1', 1));
    expect(bellCount()).toBe(1);
    expect(titleCount()).toBe(1);
  });

  it('takes the bell to 0 when the message is read in the conversation, without opening the bell', async () => {
    renderSurfaces();
    await act(() => world.arrives('m1', 1));
    await act(() => world.readByAgent(['m1']));
    expect(bellCount()).toBe(0);
    expect(titleCount()).toBe(0);
  });
});
