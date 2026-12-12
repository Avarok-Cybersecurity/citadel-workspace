/**
 * Home asks for a setup step; the owner of that dialog answers it once, whether it was already
 * mounted or mounts later (a phone's drawer). Another owner leaves the request alone.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { requestSetup, setupRequest, useSetupRequest } from '../setup-requests';

describe('a setup step asked for from Home', () => {
  afterEach((): void => setupRequest.set(null));

  it('is answered once by a mounted owner, and not by the owner of another step', () => {
    const space: () => void = vi.fn();
    const invite: () => void = vi.fn();
    renderHook((): void => { useSetupRequest('space', space); useSetupRequest('invite', invite); });
    act((): void => requestSetup('space'));
    expect([vi.mocked(space).mock.calls.length, vi.mocked(invite).mock.calls.length]).toEqual([1, 0]);
    expect(setupRequest.get()).toBeNull();
  });

  it('waits for an owner that mounts later', () => {
    requestSetup('invite');
    const invite: () => void = vi.fn();
    renderHook((): void => useSetupRequest('invite', invite));
    expect(invite).toHaveBeenCalledTimes(1);
    expect(setupRequest.get()).toBeNull();
  });
});
