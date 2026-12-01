/**
 * The sidebar's open/closed state is kept in a `__Host-` cookie: host-only, Secure, Path=/, so no
 * sibling host under the same site (every `<tenant>.work.avarok.net`) can set or shadow it. The
 * unprefixed cookie earlier releases wrote is read once, moved to the new name and expired.
 *
 * The jar is a fake: document.cookie is the I/O boundary, and these tests are about what is read
 * and written through it (a jsdom document on http:// would refuse a Secure cookie anyway).
 */
import { describe, expect, it } from 'vitest';
import {
  LEGACY_SIDEBAR_STATE_COOKIE,
  readSidebarOpen,
  SIDEBAR_STATE_COOKIE,
  writeSidebarOpen,
  type CookieJar,
} from '@/lib/sidebar-state-cookie';

type FakeJar = CookieJar & { writes: string[] };

function fakeJar(initial: string): FakeJar {
  const writes: string[] = [];
  return { writes, read: (): string => initial, write: (setCookie: string): void => { writes.push(setCookie); } };
}

describe('the sidebar state cookie', () => {
  it('is written host-only: the __Host- prefix with Secure, Path=/ and no Domain', () => {
    const jar: FakeJar = fakeJar('');
    writeSidebarOpen(jar, false);
    expect(jar.writes).toHaveLength(1);
    const cookie: string = jar.writes[0];
    expect(cookie.startsWith(`${SIDEBAR_STATE_COOKIE}=false;`)).toBe(true);
    expect(SIDEBAR_STATE_COOKIE.startsWith('__Host-')).toBe(true);
    expect(cookie).toMatch(/;\s*Secure(;|$)/);
    expect(cookie).toMatch(/;\s*Path=\/(;|$)/);
    expect(cookie).toMatch(/;\s*SameSite=Strict(;|$)/);
    expect(cookie.toLowerCase()).not.toContain('domain=');
  });

  it('reads the state back from the prefixed cookie and writes nothing', () => {
    const jar: FakeJar = fakeJar(`other=1; ${SIDEBAR_STATE_COOKIE}=false`);
    expect(readSidebarOpen(jar)).toBe(false);
    expect(jar.writes).toEqual([]);
  });

  it('prefers the prefixed cookie when both are present, and still expires the old one', () => {
    const jar: FakeJar = fakeJar(`${LEGACY_SIDEBAR_STATE_COOKIE}=true; ${SIDEBAR_STATE_COOKIE}=false`);
    expect(readSidebarOpen(jar)).toBe(false);
    expect(jar.writes).toEqual([`${LEGACY_SIDEBAR_STATE_COOKIE}=; Path=/; Max-Age=0`]);
  });

  it('migrates the unprefixed cookie once: its value moves to the new name and it expires', () => {
    const jar: FakeJar = fakeJar(`${LEGACY_SIDEBAR_STATE_COOKIE}=false`);
    expect(readSidebarOpen(jar)).toBe(false);
    expect(jar.writes).toHaveLength(2);
    expect(jar.writes[0].startsWith(`${SIDEBAR_STATE_COOKIE}=false;`)).toBe(true);
    expect(jar.writes[1]).toBe(`${LEGACY_SIDEBAR_STATE_COOKIE}=; Path=/; Max-Age=0`);
  });

  it('answers null when there is no state, or only a value that is not true or false', () => {
    expect(readSidebarOpen(fakeJar(''))).toBeNull();
    const garbage: FakeJar = fakeJar(`${SIDEBAR_STATE_COOKIE}=maybe`);
    expect(readSidebarOpen(garbage)).toBeNull();
    expect(garbage.writes).toEqual([]);
    const legacyGarbage: FakeJar = fakeJar(`${LEGACY_SIDEBAR_STATE_COOKIE}=1`);
    expect(readSidebarOpen(legacyGarbage)).toBeNull();
    expect(legacyGarbage.writes).toEqual([`${LEGACY_SIDEBAR_STATE_COOKIE}=; Path=/; Max-Age=0`]);
  });

  it('does not mistake a cookie whose name merely ends with the legacy name', () => {
    const jar: FakeJar = fakeJar(`x${LEGACY_SIDEBAR_STATE_COOKIE}=false`);
    expect(readSidebarOpen(jar)).toBeNull();
    expect(jar.writes).toEqual([]);
  });
});
