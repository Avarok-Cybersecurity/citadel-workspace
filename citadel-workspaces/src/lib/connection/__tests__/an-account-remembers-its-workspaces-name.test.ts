/**
 * The account record remembers the name of the workspace it belongs to, as last seen while signed
 * in: the first screen names a signed-out account's card by it. Written once per change, never for
 * an empty name, and only on the record of that account on that server.
 *
 * Real: the rule. Doubles: the session list (two records in an array) and the store (a spy).
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { StoredSession } from '@/types/session-types';
import type { ConnectionState } from '../state';
import { updateSessionWorkspaceName } from '../session-workspace-name';

const session = (username: string, serverAddress: string): StoredSession => ({ username, serverAddress, fullName: '', lastConnected: 0 }) as StoredSession;

function fixture(): { state: ConnectionState; mara: StoredSession; other: StoredSession; store: Mock } {
  const mara: StoredSession = session('mara', 'tidewater.example:12349');
  const other: StoredSession = session('mara', 'harbor.example:12349');
  const state: ConnectionState = { findSession: (username: string, server: string): StoredSession | undefined => [mara, other].find((s: StoredSession): boolean => s.username === username && s.serverAddress === server) } as unknown as ConnectionState;
  return { state, mara, other, store: vi.fn(async (): Promise<void> => undefined) };
}

describe("an account's record of its workspace's name", () => {
  it('is written on that account alone, and not again while the name is the same', async () => {
    const { state, mara, other, store } = fixture();
    await updateSessionWorkspaceName('mara', 'tidewater.example:12349', 'Tidewater Labs', state, store);
    expect(mara.workspaceName).toBe('Tidewater Labs');
    expect(other.workspaceName).toBeUndefined();
    expect(store).toHaveBeenCalledTimes(1);
    await updateSessionWorkspaceName('mara', 'tidewater.example:12349', ' Tidewater Labs ', state, store);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it('follows a rename', async () => {
    const { state, mara, store } = fixture();
    await updateSessionWorkspaceName('mara', 'tidewater.example:12349', 'Tidewater Labs', state, store);
    await updateSessionWorkspaceName('mara', 'tidewater.example:12349', 'Tidewater', state, store);
    expect(mara.workspaceName).toBe('Tidewater');
    expect(store).toHaveBeenCalledTimes(2);
  });

  it('never stores an empty name over a remembered one, and writes nothing for an account it does not hold', async () => {
    const { state, mara, store } = fixture();
    await updateSessionWorkspaceName('mara', 'tidewater.example:12349', 'Tidewater Labs', state, store);
    await updateSessionWorkspaceName('mara', 'tidewater.example:12349', '   ', state, store);
    await updateSessionWorkspaceName('nobody', 'tidewater.example:12349', 'Tidewater Labs', state, store);
    expect(mara.workspaceName).toBe('Tidewater Labs');
    expect(store).toHaveBeenCalledTimes(1);
  });
});
