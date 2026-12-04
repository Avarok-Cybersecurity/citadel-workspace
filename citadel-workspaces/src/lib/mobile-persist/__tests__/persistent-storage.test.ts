/**
 * The seam against scripted StorageManagers: jsdom has no `navigator.storage.persist`. The
 * client's own asking is tested in typescript-client (agent-store.test.ts), and the real
 * StorageManager in Chromium and WebKit by the in-page agent's e2e (persist.mjs).
 */
import { describe, expect, it } from 'vitest';
import { persistentStorageSeam } from '../persistent-storage';
import type { RequestPersistentStorage } from '@/lib/mobile-onboarding/lane-seams';

describe('persistent storage seam', () => {
  it('reports a granted request as persisted', async () => {
    const seam: RequestPersistentStorage = persistentStorageSeam({ persisted: async () => false, persist: async () => true });
    expect(await seam()).toBe('persisted');
  });

  it('reports a refused request as refused, the state the UI warns about', async () => {
    const seam: RequestPersistentStorage = persistentStorageSeam({ persisted: async () => false, persist: async () => false });
    expect(await seam()).toBe('refused');
  });

  it('does not ask again when the store is already persistent', async () => {
    let asked: number = 0;
    const seam: RequestPersistentStorage = persistentStorageSeam({ persisted: async () => true, persist: async () => { asked += 1; return true; } });
    expect(await seam()).toBe('persisted');
    expect(asked).toBe(0);
  });

  it('reports a browser with no way to ask as unsupported', async () => {
    expect(await persistentStorageSeam({})()).toBe('unsupported');
  });
});
