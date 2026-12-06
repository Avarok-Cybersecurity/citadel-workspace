/**
 * The chat's Calendar hears its own writes to the chat's store (scope-echo.ts), once each is
 * answered ok, and only those: a write to the member's own store or a page's is the page's or the
 * kernel's to announce, and a refused write is not heard. Over the real ports and gate.
 */
import { describe, expect, it } from 'vitest';
import type { StorageChange, Unsubscribe } from '@/lib/citadel-apps/host/glue-instance';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { withScopeEcho } from '../scope-echo';
import type { CalendarPorts } from '../ports';
import { member, TopicGroup, treeOf, type Member } from './tree-rig';

describe("a chat's Calendar hearing itself", () => {
  it("hears each write to the chat's store, and nothing else it writes", async () => {
    const amy: Member = member('amy', new Map(), treeOf({ [WORKSPACE_ROOT_ID]: null }), new TopicGroup());
    const ports: CalendarPorts = withScopeEcho(amy.ports);
    const heard: StorageChange[] = [];
    const off: Unsubscribe = ports.onStorageChanged((c: StorageChange) => heard.push(c));
    await ports.storage.set({ kind: 'scope' }, 'cal/event/a', new Uint8Array([1]));
    await ports.storage.setMany({ kind: 'scope' }, [{ key: 'cal/event/b', value: new Uint8Array([2]) }]);
    await ports.storage.remove({ kind: 'scope' }, 'cal/event/a');
    await ports.storage.set({ kind: 'user' }, 'cal/private/c', new Uint8Array([3]));
    off();
    await ports.storage.set({ kind: 'scope' }, 'cal/event/d', new Uint8Array([4]));
    expect(heard).toEqual([{ backend: 'scope', key: 'cal/event/a' }, { backend: 'scope', key: 'cal/event/b' }, { backend: 'scope', key: 'cal/event/a' }]);
  });

  it('does not hear a write that was refused', async () => {
    const amy: Member = member('amy', new Map(), treeOf({ [WORKSPACE_ROOT_ID]: null }), new TopicGroup());
    // The kernel's refusal, as the port throws it: the chat's store is full.
    const refusing: CalendarPorts = { ...amy.ports, storage: { ...amy.ports.storage, set: async (): Promise<void> => { throw new Error('a limit was reached'); } } };
    const ports: CalendarPorts = withScopeEcho(refusing);
    const heard: StorageChange[] = [];
    ports.onStorageChanged((c: StorageChange) => heard.push(c));
    await expect(ports.storage.set({ kind: 'scope' }, 'cal/event/x', new Uint8Array([1]))).rejects.toThrow('a limit was reached');
    expect(heard).toEqual([]);
  });
});
