/**
 * Leaving a group says, on the page, that this session's member left: the same event a kick or
 * another member's leave raises, so the group's installs drop this member too, told by this
 * member's own browser (lib/citadel-apps/group-chat-membership.ts).
 *
 * Mocked: the group request sender only, the wire boundary; it answers with the cid that left as
 * the real one does. The hook, its state and the page's event emitter are real.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import type { UseGroupConversationsResult } from '../use-group-conversations.types';

vi.mock('@/lib/group-conversations/group-requests', async (importOriginal: () => Promise<typeof import('@/lib/group-conversations/group-requests')>) => ({
  ...(await importOriginal()),
  sendGroupLeave: async (): Promise<bigint> => 42n,
}));

const { useGroupConversations } = await import('../use-group-conversations');

type Left = { groupId: string; memberCid: bigint };
let stop: (() => void) | null = null;
afterEach((): void => { stop?.(); stop = null; });

describe('leaving a group says who left', () => {
  it('raises member-left for this session once the leave is sent', async () => {
    const heard: Left[] = [];
    stop = eventEmitter.on<Left>('group:member-left', (left: Left): void => { heard.push(left); });
    const hook: RenderHookResult<UseGroupConversationsResult, unknown> = renderHook((): UseGroupConversationsResult => useGroupConversations());
    await act(async (): Promise<void> => { await hook.result.current.leaveGroup('5:9'); });
    expect(heard).toEqual([{ groupId: '5:9', memberCid: 42n }]);
  });
});
