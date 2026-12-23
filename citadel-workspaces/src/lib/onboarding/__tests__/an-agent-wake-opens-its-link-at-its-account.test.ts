/**
 * A wake the agent raised (`LiveSessionWake`, sender text D): its click opens the account with
 * `open=wake:<token>`, and the token is kept as the wake link it is, for that account on the
 * link's server, exactly as a pushed notice's is -- so it resolves only through that account's
 * session (a-wake-link-opens-only-at-its-account). It is never stashed as a workspace target,
 * and a malformed token refuses the link whole.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { parseAccountLink, type AccountLink } from '../account-link';
import { keepLinkTarget } from '../keep-link-target';
import { takeLinkTarget } from '../link-target';
import { peekPendingRedirect, takePendingRedirect, type RedirectStorage } from '@/lib/share/pending-redirect';

const TOKEN: string = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';
const SERVER: string = 'acme.work.avarok.net';

function memoryStorage(): RedirectStorage {
  const raw: Map<string, string> = new Map<string, string>();
  return {
    getItem: (key: string): string | null => raw.get(key) ?? null,
    setItem: (key: string, value: string): void => { raw.set(key, value); },
    removeItem: (key: string): void => { raw.delete(key); },
  };
}

const parse = (query: string): AccountLink | null => parseAccountLink(new URLSearchParams(query));

let storage: RedirectStorage;
beforeEach((): void => {
  storage = memoryStorage();
  takePendingRedirect(null);
  takeLinkTarget(['conversation', 'call', 'requests', 'settings', 'node', 'wake']);
});

describe('a wake target', () => {
  it('reads the token, and only a token', () => {
    expect(parse(`account=bob&server=${SERVER}&open=wake:${TOKEN}`)).toEqual({ username: 'bob', server: SERVER, open: { kind: 'wake', token: TOKEN } });
    for (const open of ['wake:', `wake:${TOKEN}x`, `wake:${TOKEN.slice(1)}`, `wake:${TOKEN.slice(1)}/`, `wake:${TOKEN.slice(1)}%`, `wake: ${TOKEN.slice(1)}`]) {
      expect(parse(`account=bob&server=${SERVER}&open=${encodeURIComponent(open)}`), open).toBeNull();
    }
  });

  /** Control: stash the wake as any other target in keepLinkTarget → nothing is kept for bob. */
  it('is kept as a wake link for its account on its server, and never stashed', () => {
    const link: AccountLink | null = parse(`account=bob&server=${SERVER}&open=wake:${TOKEN}`);
    if (link === null) throw new Error('a well-formed link');
    keepLinkTarget(link, storage);
    expect(peekPendingRedirect(storage)).toEqual({ token: TOKEN, server: SERVER, account: 'bob' });
    expect(takeLinkTarget(['wake'])).toBeNull();
  });

  it('keeps nothing when the link names no server, and the account still opens', () => {
    const link: AccountLink | null = parse(`account=bob&open=wake:${TOKEN}`);
    expect(link).toEqual({ username: 'bob', open: { kind: 'wake', token: TOKEN } });
    if (link === null) return;
    keepLinkTarget(link, storage);
    expect(peekPendingRedirect(storage)).toBeNull();
  });

  it('leaves every other target to the workspace, as before', () => {
    const link: AccountLink | null = parse('account=bob&open=conversation:7');
    if (link === null) throw new Error('a well-formed link');
    keepLinkTarget(link, storage);
    expect(peekPendingRedirect(storage)).toBeNull();
    expect(takeLinkTarget(['conversation'])).toEqual({ kind: 'conversation', peerCid: 7n });
  });
});
