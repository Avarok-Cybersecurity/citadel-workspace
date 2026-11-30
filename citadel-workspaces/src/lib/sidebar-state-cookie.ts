/**
 * Where the sidebar keeps its open/closed state between visits: a `__Host-` cookie, so it is
 * host-only and Secure and no sibling host on the same site can set or shadow it. Earlier releases
 * wrote an unprefixed `sidebar:state` (and never read it back); it is read once, moved to the new
 * name and expired.
 *
 * Pure over a CookieJar: the one I/O is document.cookie, behind `documentCookieJar`.
 */

export const SIDEBAR_STATE_COOKIE: string = '__Host-sidebar-state';
export const LEGACY_SIDEBAR_STATE_COOKIE: string = 'sidebar:state';
const MAX_AGE_S: number = 60 * 60 * 24 * 7;

export interface CookieJar {
  /** The `name=value; name=value` string a page reads from document.cookie. */
  read(): string;
  /** One Set-Cookie string, as a page assigns to document.cookie. */
  write(setCookie: string): void;
}

export const documentCookieJar: CookieJar = {
  read: (): string => document.cookie,
  write: (setCookie: string): void => {
    document.cookie = setCookie;
  },
};

function cookieValue(all: string, name: string): string | null {
  for (const pair of all.split(';')) {
    const at: number = pair.indexOf('=');
    if (at !== -1 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return null;
}

function openFrom(value: string | null): boolean | null {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

export function writeSidebarOpen(jar: CookieJar, open: boolean): void {
  jar.write(`${SIDEBAR_STATE_COOKIE}=${open}; Path=/; Max-Age=${MAX_AGE_S}; Secure; SameSite=Strict`);
}

/** The stored state, or null when there is none; moves a legacy cookie to the new name once. */
export function readSidebarOpen(jar: CookieJar): boolean | null {
  const all: string = jar.read();
  const current: string | null = cookieValue(all, SIDEBAR_STATE_COOKIE);
  const legacy: string | null = cookieValue(all, LEGACY_SIDEBAR_STATE_COOKIE);
  const open: boolean | null = openFrom(current ?? legacy);
  if (legacy === null) return open;
  if (current === null && open !== null) writeSidebarOpen(jar, open);
  jar.write(`${LEGACY_SIDEBAR_STATE_COOKIE}=; Path=/; Max-Age=0`);
  return open;
}
