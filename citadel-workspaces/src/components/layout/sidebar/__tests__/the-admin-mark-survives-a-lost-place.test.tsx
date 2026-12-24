/**
 * The top bar's administrator mark comes back once the window has its place in the account again.
 *
 * CI (PR #548, test:crud): every admin action passed, the Members list crowned the admin, and the
 * top-bar avatar carried no mark for the rest of the run. The mark is `useOwnStanding`, a known
 * yes to ManageRoles at the workspace root. Its fetch had four attempts in about 4.6 seconds and
 * then stopped for good, starting again only on a role change, a reconnection or a session
 * switch. Spend them while the window is out of its account and nothing ever asks again.
 *
 * Real: the permissions provider, the permissions service and its cache, usePermission and
 * useOwnStanding. Mocked: who is signed in (the connection manager's in-memory record, which a
 * sign-in this test does not run would write) and the one request that leaves the page,
 * `getUserPermissions`. Its answer is fed back as the `user:permissions:loaded` event the
 * response handler emits.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { eventEmitter } from '@/lib/event-emitter';
import { permissionsService } from '@/lib/permissions-service';
import WorkspaceService from '@/lib/workspace-service';
import { OWNERSHIP_REFUSAL } from '@/lib/sessions/ownership-refusal';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

vi.mock('@/lib/connection', async (importOriginal: () => Promise<Record<string, unknown>>) => {
  const real: Record<string, unknown> = await importOriginal();
  const manager: object = real.connectionManager as object;
  return {
    ...real,
    connectionManager: new Proxy(manager, {
      get(target: object, key: string | symbol): unknown {
        if (key === 'getConnectionInfo') return (): { cid: bigint; username: string } => ({ cid: 7n, username: 'admin' });
        return Reflect.get(target, key);
      },
    }),
  };
});

import { useOwnStanding } from '../use-persist-own-standing';

/** Whether the window holds its place in the account: until then every request is refused. */
let placed: boolean = false;
let asked: number = 0;

function wrapper({ children }: { children: ReactNode }): JSX.Element {
  return <PermissionsProvider>{children}</PermissionsProvider>;
}

/** Lets the timers and the promises they start run, for `ms` of page time. */
async function pass(ms: number): Promise<void> {
  await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); });
}

beforeEach((): void => {
  vi.useFakeTimers();
  placed = false;
  asked = 0;
  permissionsService.clearCache();
  vi.spyOn(WorkspaceService, 'getUserPermissions').mockImplementation(async (userId: string, domainId: string): Promise<void> => {
    asked += 1;
    if (!placed) throw new Error(OWNERSHIP_REFUSAL);
    eventEmitter.emit('user:permissions:loaded', { userId, domainId, permissions: ['All'] });
  });
});

afterEach((): void => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Mounts the mark while the window has lost its place, and lets the quick attempts all be refused. */
async function markWhileOutOfPlace(): Promise<{ current: boolean }> {
  const { result } = renderHook(() => useOwnStanding(), { wrapper });
  await pass(6_000);
  expect(asked).toBeGreaterThanOrEqual(4);
  expect(result.current).toBe(false);
  return result;
}

describe('the administrator mark, after the window lost its place in the account', () => {
  it('appears as soon as the window has its place again', async (): Promise<void> => {
    const mark: { current: boolean } = await markWhileOutOfPlace();

    placed = true;
    // What every way back into a session announces once the workspace service points at it:
    // the start-up claim, a window joining again (use-detached-window), and every sign-in.
    act((): void => {
      eventEmitter.emit('session:activated', { cid: '7', username: 'admin', serverAddress: 'x:1', activationType: 'claim' });
    });
    await pass(1_000);

    expect(mark.current).toBe(true);
  });

  it('appears in the end even when nothing announces the way back', async (): Promise<void> => {
    const mark: { current: boolean } = await markWhileOutOfPlace();

    placed = true;
    await pass(2 * 60_000);

    expect(mark.current).toBe(true);
  });

  it('keeps asking at a patient pace, not in a tight loop', async (): Promise<void> => {
    await markWhileOutOfPlace();
    const before: number = asked;

    await pass(10 * 60_000);

    expect(asked).toBeGreaterThan(before);
    // At most one request a minute once the quick attempts are spent.
    expect(asked - before).toBeLessThanOrEqual(12);
  });
});

it('the root is the domain the mark asks about', async (): Promise<void> => {
  placed = true;
  const { result } = renderHook(() => useOwnStanding(), { wrapper });
  await pass(500);
  expect(vi.mocked(WorkspaceService.getUserPermissions)).toHaveBeenCalledWith('admin', WORKSPACE_ROOT_ID);
  expect(result.current).toBe(true);
});
