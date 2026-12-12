/**
 * A members list that did not arrive had no way to ask again but to open another space and come back.
 * `reloadMembers` sends the request again and goes back to loading; the answer then fills the list.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const service: { calls: string[]; fail: boolean } = vi.hoisted(() => ({ calls: [], fail: true }));
// The send is agent I/O; the event bus the answer comes back on is the real one.
vi.mock('@/lib/workspace-service', () => ({
  default: { listMembers: async (domain: string): Promise<void> => { service.calls.push(domain); if (service.fail) throw new Error('no connection'); } },
}));

import { eventEmitter } from '@/lib/event-emitter';
import { useDomainMembers, type DomainMembers } from '../use-domain-members';

describe('trying the members list again', () => {
  it('asks again, shows loading, and then the answer', async () => {
    const { result }: { result: { current: DomainMembers } } = renderHook(() => useDomainMembers('workspace-root'));
    await waitFor((): void => expect(result.current.membersUnavailable).toBe(true));

    service.fail = false;
    act((): void => result.current.reloadMembers());
    expect(result.current.isLoadingMembers).toBe(true);
    expect(result.current.membersUnavailable).toBe(false);
    await waitFor((): void => expect(service.calls).toEqual(['workspace-root', 'workspace-root']));

    act((): void => { eventEmitter.emit('members:loaded', { domainId: 'workspace-root', members: [{ id: 'ada', username: 'ada' }] }); });
    expect(result.current.members.map((m) => m.username)).toEqual(['ada']);
    expect(result.current.isLoadingMembers).toBe(false);
  });
});
