/**
 * Calling knows who this tab is as soon as chat does.
 *
 * Staging, live audit D13 (2026-12-25), on a phone: a conversation opened by a full page load sent a
 * chat message at 5.9 s that was delivered, while Start call pressed at the same moment said "The
 * call system could not start. Reload, then call again" -- and the callee's side said "Missed an
 * incoming call". Pressed at 15 s, the same call rang. The call layer read its identity from the
 * connection's (`connectionManager.getConnectionInfo()`), polled every 2 s, which settles after the
 * tab's own (`getCurrentCid`, instanceManager first) that the messenger beside it uses. Until it
 * did, `ensureManager` had no CID and the call was refused.
 *
 * Real instanceManager and event bus: the subject is which source is read, and when.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useCallIdentity } from '../use-call-identity';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { connectionManager } from '@/lib/connection';

afterEach(() => { act(() => instanceManager.setCid(null)); });

describe("the call layer's identity", () => {
  it("is the tab's, the moment the tab has one, while the connection's is still unset", async () => {
    expect(connectionManager.getConnectionInfo()).toBeNull();
    const { result } = renderHook(() => useCallIdentity());
    act(() => instanceManager.setCid(42n));
    // Well inside the old 2 s poll: the change itself is what is heard.
    await waitFor(() => expect(result.current).toBe(42n), { timeout: 700 });
  });

  it('is read at mount when the tab already has one', async () => {
    act(() => instanceManager.setCid(7n));
    const { result } = renderHook(() => useCallIdentity());
    await waitFor(() => expect(result.current).toBe(7n), { timeout: 700 });
  });

  it('follows the tab to no identity on sign-out', async () => {
    act(() => instanceManager.setCid(9n));
    const { result } = renderHook(() => useCallIdentity());
    await waitFor(() => expect(result.current).toBe(9n), { timeout: 700 });
    act(() => instanceManager.setCid(null));
    await waitFor(() => expect(result.current).toBeNull(), { timeout: 1500 });
  });
});
