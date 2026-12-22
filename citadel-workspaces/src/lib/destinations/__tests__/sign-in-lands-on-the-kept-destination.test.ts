/**
 * Every post-sign-in path calls `resolvePendingRedirect(navigate, fallback)` (resolve-here.ts):
 * Landing, Connect, the session switch and the loader's `ready`. Before this, a visitor sent from
 * /messages to sign-in came back to the fallback, /workspace, every time.
 *
 * Mocked: secure-links-api (the workspace server's answer to Resolve, the one wire seam) and
 * tab-context (IndexedDB). Storage is the real jsdom sessionStorage.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolveOutcome } from '@/lib/workspace-service/secure-links-operations';

const SERVER: string = 'team.work.example.com';
vi.mock('@/lib/share/secure-links-api', () => ({
  secureLinksApi: {
    ready: (): boolean => true,
    resolve: async (): Promise<ResolveOutcome> => ({ kind: 'resolved', target: '/directory' }),
  },
}));
vi.mock('@/lib/tab-context', () => ({
  getSelectedUser: async (): Promise<unknown> => ({ selectedUsername: 'me', selectedServerAddress: SERVER, selectedCid: 42n }),
}));

const { resolvePendingRedirect } = await import('@/lib/share/resolve-here');
const { keepDestination, peekDestination } = await import('../pending-destination');
const { capturePendingRedirect } = await import('@/lib/share/pending-redirect');

describe('after sign-in', () => {
  beforeEach(() => sessionStorage.clear());

  it('goes where the visitor was going, not to the fallback', async () => {
    keepDestination('/messages?peer=7', sessionStorage, Date.now());
    const went: string[] = [];
    await resolvePendingRedirect((p: string) => went.push(p), '/workspace');
    expect(went).toEqual(['/messages?peer=7']);
    expect(peekDestination(sessionStorage, Date.now())).toBeNull();
  });

  it('goes there from the loader too, which has no fallback', async () => {
    keepDestination('/settings/privacy', sessionStorage, Date.now());
    const went: string[] = [];
    await resolvePendingRedirect((p: string) => went.push(p), null);
    expect(went).toEqual(['/settings/privacy']);
  });

  it('takes the fallback when nothing was kept', async () => {
    const went: string[] = [];
    await resolvePendingRedirect((p: string) => went.push(p), '/workspace');
    expect(went).toEqual(['/workspace']);
  });

  it('lets a secure link win, and drops the kept destination', async () => {
    keepDestination('/messages', sessionStorage, Date.now());
    capturePendingRedirect(`?redirect=${'A'.repeat(43)}&server=${SERVER}`, sessionStorage, () => {});
    const went: string[] = [];
    await resolvePendingRedirect((p: string) => went.push(p), '/workspace');
    expect(went).toEqual(['/directory']);
    expect(peekDestination(sessionStorage, Date.now())).toBeNull();
  });
});
