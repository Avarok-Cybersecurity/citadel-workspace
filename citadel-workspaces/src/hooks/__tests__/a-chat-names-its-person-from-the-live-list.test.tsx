/**
 * Reported 2026-12-11: a chat opened before the member list had loaded kept "Peer JCPP70" in its
 * header beside a sidebar row reading "Fred Braun". The name was written into the address when
 * the chat opened (`p2pUser=`) and never looked up again.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { recordMemberNames } from '@/lib/member-names';
import { shortPeerHandle } from '@/lib/peer-display';

type Listed = { cid: bigint; username: string };
const lists: { contacts: { cid: string; username: string }[]; workspace: Listed[] } = vi.hoisted(() => ({ contacts: [], workspace: [] }));

// The agent's two listings are the only things stood in for: they arrive over the wire.
vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): unknown => ({ registeredPeers: lists.contacts }) }));
vi.mock('@/lib/workspace-peers', () => ({ workspacePeerWithCid: (cid: bigint): Listed | undefined => lists.workspace.find((p: Listed): boolean => p.cid === cid) }));

import { useChatPeer } from '../use-chat-peer';

const FRED: bigint = 8123456789012345678n;
const HANDLE: string = `Peer ${shortPeerHandle(FRED) ?? ''}`;

describe('who a chat is with', () => {
  beforeEach(() => { lists.contacts = []; lists.workspace = []; });

  it('replaces the handle the address was written with once the agent lists the person', () => {
    const { result } = renderHook(() => useChatPeer(FRED, HANDLE));
    expect(result.current).toEqual({ name: HANDLE, username: undefined });

    act(() => { lists.workspace = [{ cid: FRED, username: 'fred1' }]; eventEmitter.emit('p2p:peers-updated', undefined); });
    expect(result.current).toEqual({ name: 'fred1', username: 'fred1' });

    act(() => recordMemberNames([{ id: 'fred1', displayName: 'Fred Braun' }]));
    expect(result.current).toEqual({ name: 'Fred Braun', username: 'fred1' });
  });

  it('believes the list over a different name in the address', () => {
    lists.contacts = [{ cid: FRED.toString(), username: 'fred2' }];
    const { result } = renderHook(() => useChatPeer(FRED, 'someone-else'));
    expect(result.current).toEqual({ name: 'fred2', username: 'fred2' });
  });

  it('uses the name in the address while nothing lists the person', () => {
    const { result } = renderHook(() => useChatPeer(FRED, 'bob0924'));
    expect(result.current).toEqual({ name: 'bob0924', username: 'bob0924' });
  });

  it('never takes a stand-in for a username, which would address pictures, shares and requests', () => {
    lists.contacts = [{ cid: FRED.toString(), username: HANDLE }];
    const { result } = renderHook(() => useChatPeer(FRED, HANDLE));
    expect(result.current.username).toBeUndefined();
  });
});
