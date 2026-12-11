/**
 * The record that says this device can sign itself in (signsInWithDeviceKey) survives every later
 * sign-in of the account, and goes when the person signs out: what is left then asks for a
 * password or a security key. The state is the production one; storage is the injected seam.
 */
import { describe, expect, it, vi } from 'vitest';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import type { StoredSessions } from '@/types/session-types';
import { noteDeviceKey } from '../device-key-note';
import { handleAuthSuccess } from '../session-management';
import { removeSession } from '../session-list';
import { ConnectionState } from '../state';
import type { ConnectionIO } from '../io';
import type { AuthSuccessParams } from '../types';

const ALICE: AuthSuccessParams = { username: 'alice', fullName: 'Alice', serverAddress: 'acme.work.avarok.net', securitySettings: getDefaultSecuritySettings(), cid: 1n };

function storage(): { io: ConnectionIO; kept: () => StoredSessions | null } {
  let kept: StoredSessions | null = null;
  const io: ConnectionIO = {
    loadSessionsFromLocalDB: vi.fn(async (): Promise<StoredSessions | null> => structuredClone(kept)),
    storeSessionsToLocalDB: vi.fn(async (s: StoredSessions): Promise<void> => { kept = structuredClone(s); }),
    setSelectedUser: vi.fn(async (): Promise<void> => undefined),
    setWorkspaceConnectionId: vi.fn(), updateConnectionService: vi.fn(), emitEvent: vi.fn(),
  } as unknown as ConnectionIO;
  return { io, kept: () => kept };
}

describe("the note that this device has a key of its own", () => {
  it('is stored, outlives a later password sign-in, and goes with a sign-out', async () => {
    const { io, kept } = storage();
    const state: ConnectionState = new ConnectionState((): boolean => true);
    await handleAuthSuccess(ALICE, state, io);
    expect(kept()?.sessions[0]?.signsInWithDeviceKey).toBeUndefined();

    await noteDeviceKey('alice', ALICE.serverAddress, state, io);
    expect(kept()?.sessions[0]?.signsInWithDeviceKey).toBe(true);

    await handleAuthSuccess(ALICE, state, io);
    expect(kept()?.sessions[0]?.signsInWithDeviceKey).toBe(true);

    await removeSession('alice', ALICE.serverAddress, state, io);
    await handleAuthSuccess(ALICE, state, io);
    expect(kept()?.sessions.find((s) => s.username === 'alice')?.signsInWithDeviceKey).toBeUndefined();
  });
});
