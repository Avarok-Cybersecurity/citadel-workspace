/**
 * A wake notice's link (docs/plans/wake-notifications-flow-and-tests.md §1-§3, T4): kept like a
 * secure link, across sign-in and reload, but opened only through the session of the one account
 * the notice was for. Another account's session leaves it waiting, untouched, for the switch the
 * notice asks for. A target that comes back off the grammar, and every refusal, land on the
 * workspace saying the notification has expired. The deps are the I/O boundary, passed in.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { capturePendingRedirect, keepWakeLink, peekPendingRedirect, takePendingRedirect, type PendingRedirect, type RedirectStorage } from '../pending-redirect';
import { resolvePendingRedirectWith, UNAVAILABLE_COPY, type RedirectDeps, type UnavailableNotice } from '../resolve-pending-redirect';
import type { ResolveOutcome } from '@/lib/workspace-service/secure-links-operations';

const SERVER: string = 'work.example.com';
const WAKE: Required<PendingRedirect> = { token: 'w'.repeat(43), server: SERVER, account: 'bob' };

function memoryStorage(): RedirectStorage & { raw: Map<string, string> } {
  const raw: Map<string, string> = new Map<string, string>();
  return {
    raw,
    getItem: (key: string): string | null => raw.get(key) ?? null,
    setItem: (key: string, value: string): void => { raw.set(key, value); },
    removeItem: (key: string): void => { raw.delete(key); },
  };
}

let storage: ReturnType<typeof memoryStorage>;
beforeEach((): void => {
  storage = memoryStorage();
  takePendingRedirect(null);
});

describe('keeping a wake link', () => {
  it('keeps the token, the server and the account, and reads them back after a reload', () => {
    expect(keepWakeLink(WAKE, storage)).toBe(true);
    expect(peekPendingRedirect(storage)).toEqual(WAKE);
    expect(peekPendingRedirect(memoryStorage())).toBeNull();
  });

  it.each([
    ['a short token', { ...WAKE, token: 'w'.repeat(42) }],
    ['a token with a slash', { ...WAKE, token: `${'w'.repeat(42)}/` }],
    ['a server that is a URL', { ...WAKE, server: 'https://evil.example' }],
    ['an empty account', { ...WAKE, account: '' }],
    ['an account with a newline', { ...WAKE, account: 'bob\nx' }],
    ['an account with a zero-width space', { ...WAKE, account: 'bo​b' }],
  ])('keeps nothing for %s', (_name: string, link: Required<PendingRedirect>) => {
    expect(keepWakeLink(link, storage)).toBe(false);
    expect(peekPendingRedirect(storage)).toBeNull();
  });

  it('reads nothing from stored text it did not write', () => {
    keepWakeLink(WAKE, storage);
    const [key] = [...storage.raw.keys()];
    for (const text of [`${WAKE.token}\n${SERVER}\nbob\nextra`, `${WAKE.token}\n${SERVER}\nbo b`, `${WAKE.token}\n${SERVER}\n`]) {
      storage.raw.set(key, text);
      expect(peekPendingRedirect(storage), JSON.stringify(text)).toBeNull();
    }
  });
});

type TestDeps = RedirectDeps & { navigated: string[]; told: UnavailableNotice[]; resolved: string[] };

function deps(account: string, answer: ResolveOutcome): TestDeps {
  const navigated: string[] = [];
  const told: UnavailableNotice[] = [];
  const resolved: string[] = [];
  return {
    navigated, told, resolved,
    peek: (): PendingRedirect | null => peekPendingRedirect(storage),
    take: (): PendingRedirect | null => takePendingRedirect(storage),
    ready: (): boolean => true,
    sessionServer: async (): Promise<string | null> => SERVER,
    sessionAccount: async (): Promise<string | null> => account,
    resolve: async (token: string): Promise<ResolveOutcome> => { resolved.push(token); return answer; },
    navigate: (path: string): void => { navigated.push(path); },
    unavailable: (notice: UnavailableNotice): void => { told.push(notice); },
  };
}

describe('opening a wake link after sign-in', () => {
  it("opens through its own account's session", async () => {
    keepWakeLink(WAKE, storage);
    const d: TestDeps = deps('bob', { kind: 'resolved', target: '/messages?peer=alice' });
    await resolvePendingRedirectWith(d, '/workspace');
    expect(d.navigated).toEqual(['/messages?peer=alice']);
    expect(d.told).toEqual([]);
    expect(peekPendingRedirect(storage)).toBeNull();
  });

  it("is left waiting, unasked, through another account's session, then opens at its own", async () => {
    keepWakeLink(WAKE, storage);
    const carol: TestDeps = deps('carol', { kind: 'resolved', target: '/messages' });
    await resolvePendingRedirectWith(carol, '/workspace');
    expect(carol.resolved).toEqual([]);
    expect(carol.navigated).toEqual(['/workspace']);
    expect(carol.told).toEqual([]);
    expect(peekPendingRedirect(storage)).toEqual(WAKE);

    const bob: TestDeps = deps('bob', { kind: 'resolved', target: '/messages' });
    await resolvePendingRedirectWith(bob, '/workspace');
    expect(bob.resolved).toEqual([WAKE.token]);
    expect(bob.navigated).toEqual(['/messages']);
  });

  it.each([
    ['protocol-relative', '//evil.example'],
    ['a backslash host', '/\\evil'],
    ['javascript:', 'javascript:alert(1)'],
    ['percent-encoded slashes', '/%2F%2Fevil.example'],
    ['a tab', '/work\tspace'],
    ['a newline', '/workspace\n'],
  ])('refuses a target edited to %s and says the notification has expired', async (_name: string, target: string) => {
    keepWakeLink(WAKE, storage);
    const d: TestDeps = deps('bob', { kind: 'resolved', target });
    await resolvePendingRedirectWith(d, null);
    expect(d.navigated).toEqual(['/workspace']);
    expect(d.told).toEqual([UNAVAILABLE_COPY.wakeExpired]);
  });

  it('lands on the workspace saying it expired when the server refuses it (expired, or not this account)', async () => {
    keepWakeLink(WAKE, storage);
    const d: TestDeps = deps('bob', { kind: 'unavailable' });
    await resolvePendingRedirectWith(d, '/workspace');
    expect(d.navigated).toEqual(['/workspace']);
    expect(d.told).toEqual([UNAVAILABLE_COPY.wakeExpired]);
  });

  it('a shared link still opens for whichever account is signed in', async () => {
    capturePendingRedirect(`?redirect=${WAKE.token}&server=${SERVER}`, storage, (): void => {});
    const d: TestDeps = deps('carol', { kind: 'resolved', target: '/messages' });
    await resolvePendingRedirectWith(d, '/workspace');
    expect(d.navigated).toEqual(['/messages']);
  });
});
