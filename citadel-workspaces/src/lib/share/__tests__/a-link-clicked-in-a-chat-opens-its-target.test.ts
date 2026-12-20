/**
 * Live, agent 0.15.30: a secure link to a folder, sent in a chat and clicked there, opened the
 * landing page; picking one's own account there landed in that same chat, with no sign of the
 * folder. Two defects made that:
 *
 *  1. The click was routed in place (DocumentLink), so boot's capture never ran: the landing page
 *     opened with `?redirect=` in the address and nothing kept.
 *  2. An account card switches with switchToSession, which went to the account's last place (the
 *     chat) without looking for a waiting link.
 *
 * Driven through the real capture, the real resolver and the real switch sequence. What is
 * replaced is I/O only: the agent claim, IndexedDB selection, BroadcastChannel presence, post-auth
 * requests, and the workspace server's answer to Resolve (secure-links-api is the one wire seam).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolveOutcome } from '@/lib/workspace-service/secure-links-operations';

const TOKEN: string = 'A'.repeat(43);
const SERVER: string = 'team.work.example.com';
const FOLDER: string = '/workspace?section=files&peer_id=server&path=%2Fplans';
const CHAT: string = '/workspace?showP2P=true&channel=77';

const wire: { ready: boolean; answer: ResolveOutcome; asked: string[] } = { ready: true, answer: { kind: 'resolved', target: FOLDER }, asked: [] };
vi.mock('@/lib/share/secure-links-api', () => ({
  secureLinksApi: {
    ready: (): boolean => wire.ready,
    resolve: async (token: string): Promise<ResolveOutcome> => { wire.asked.push(token); return wire.answer; },
  },
}));
const tab: { server: string | null } = { server: SERVER };
vi.mock('@/lib/tab-context', () => ({
  setSelectedUser: async (): Promise<void> => {},
  getSelectedUser: async (): Promise<unknown> => (tab.server === null ? null : { selectedUsername: 'me', selectedServerAddress: tab.server, selectedCid: 42n }),
}));
vi.mock('@/lib/sessions/claim-session', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()), claimSessionForThisTab: async (): Promise<unknown> => ({ status: 'claimed' }),
}));
vi.mock('@/lib/connection', async (importOriginal: () => Promise<typeof import('@/lib/connection')>) => {
  const real: typeof import('@/lib/connection') = await importOriginal();
  const { doubleOf } = await import('@/test/singleton-double');
  return {
    ...real,
    connectionManager: doubleOf(real.connectionManager, {
      setActiveSessionIndex: (async (): Promise<void> => {}) as never,
      getTabSelectedSession: (async (): Promise<null> => null) as never,
    }),
  };
});
const notices: { title: string; description: unknown; duration: unknown }[] = [];
vi.mock('sonner', () => ({ toast: { error: (title: string, o: { description: unknown; duration: unknown }): void => { notices.push({ title, ...o }); } } }));
vi.mock('@/lib/multi-instance', () => ({ instanceManager: { setCid: (): void => {} }, instanceChannel: { announcePresence: (): void => {} } }));
vi.mock('@/lib/post-auth-setup', () => ({ postAuthSetup: async (): Promise<void> => {} }));
vi.mock('@/lib/sessions/last-accessed', () => ({ markLastAccessed: (): void => {} }));
vi.mock('@/lib/sessions/last-location', () => ({ readLastLocation: (): string => CHAT }));

const { catchSecureLink } = await import('../use-secure-link-in-address');
const { resolvePendingRedirectInPlace } = await import('../resolve-here');
const { peekPendingRedirect, takePendingRedirect } = await import('../pending-redirect');
const { browserSessionStorage } = await import('@/lib/chat/draft-handoff');
const { switchToSession } = await import('@/lib/sessions/switch-to-session');

const LINK: { pathname: string; search: string; hash: string } = { pathname: '/', search: `?redirect=${TOKEN}&server=${SERVER}`, hash: '' };
const pending = (): ReturnType<typeof peekPendingRedirect> => peekPendingRedirect(browserSessionStorage());

function switchAs(navigated: string[]): Promise<void> {
  return switchToSession({ cid: 42n, username: 'me', server_address: SERVER, workspaceName: 'Team', storedSessionIndex: -1 }, {
    navigate: (path: string): void => { navigated.push(path); }, toast: (): void => {},
    confirm: async (): Promise<boolean> => false, signInAs: (): void => {}, signInAgain: (): void => {},
  });
}

beforeEach((): void => {
  takePendingRedirect(browserSessionStorage());
  wire.ready = true; wire.answer = { kind: 'resolved', target: FOLDER }; wire.asked = [];
  tab.server = SERVER;
  notices.length = 0;
});

describe('a secure link routed inside the app', () => {
  it('is kept, and its keys leave the address', () => {
    const replaced: string[] = [];
    expect(catchSecureLink(LINK, (url: string): void => { replaced.push(url); })).toEqual({ token: TOKEN, server: SERVER });
    expect(pending()).toEqual({ token: TOKEN, server: SERVER });
    expect(replaced).toEqual(['/']);
  });

  it('control: an address that is not a secure link is not touched', () => {
    const replaced: string[] = [];
    expect(catchSecureLink({ pathname: '/workspace', search: '?nodeId=n1', hash: '' }, (url: string): void => { replaced.push(url); })).toBeNull();
    expect(catchSecureLink({ pathname: '/workspace', search: `?redirect=${TOKEN}&server=${SERVER}`, hash: '' }, (): void => {})).toBeNull();
    expect(replaced).toEqual([]);
    expect(pending()).toBeNull();
  });

  it('opens at once in a tab already signed in on its server', async () => {
    catchSecureLink(LINK, (): void => {});
    const navigated: string[] = [];
    expect(await resolvePendingRedirectInPlace((p: string): void => { navigated.push(p); })).toBe(true);
    expect(wire.asked).toEqual([TOKEN]);
    expect(navigated).toEqual([FOLDER]);
    expect(pending()).toBeNull();
  });

  it('waits for sign-in in a tab signed in somewhere else, untouched', async () => {
    tab.server = 'other.example.com';
    catchSecureLink(LINK, (): void => {});
    const navigated: string[] = [];
    expect(await resolvePendingRedirectInPlace((p: string): void => { navigated.push(p); })).toBe(false);
    expect(wire.asked).toEqual([]);
    expect(navigated).toEqual([]);
    expect(pending()).toEqual({ token: TOKEN, server: SERVER });
  });

  it('waits for sign-in in a tab with no session yet', async () => {
    wire.ready = false;
    catchSecureLink(LINK, (): void => {});
    expect(await resolvePendingRedirectInPlace((): void => {})).toBe(false);
    expect(pending()).not.toBeNull();
  });
});

describe('picking a live account on the landing page with a link waiting', () => {
  it('lands on the link, not where the account last was', async () => {
    catchSecureLink(LINK, (): void => {});
    const navigated: string[] = [];
    await switchAs(navigated);
    expect(navigated).toEqual([FOLDER]);
    expect(pending()).toBeNull();
    expect(notices).toEqual([]);
  });

  it('control: with no link waiting it goes back where the account was', async () => {
    const navigated: string[] = [];
    await switchAs(navigated);
    expect(navigated).toEqual([CHAT]);
    expect(wire.asked).toEqual([]);
  });

  it('an unavailable link says so, and does not fall back to the chat silently', async () => {
    wire.answer = { kind: 'unavailable' };
    catchSecureLink(LINK, (): void => {});
    const navigated: string[] = [];
    await switchAs(navigated);
    expect(wire.asked).toEqual([TOKEN]);
    expect(navigated).toEqual([CHAT]);
    // Said, and kept on screen until dismissed: never a quiet arrival in the chat.
    expect(notices).toEqual([{ title: "This link isn't available to you", description: expect.stringContaining('expired'), duration: Infinity, closeButton: true }]);
  });
});
