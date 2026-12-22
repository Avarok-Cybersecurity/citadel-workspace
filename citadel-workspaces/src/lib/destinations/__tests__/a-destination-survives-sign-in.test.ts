/**
 * Where a signed-out visitor was going, kept across sign-in: by the workspace loader as it leaves
 * for sign-in, and by `?continue=` for links made outside the page. Validated going in and coming
 * out, taken once, dropped when stale.
 *
 * Storage is an in-memory `HandoffStorage` (a Map), the same three methods sessionStorage has:
 * the store's only I/O, and what makes "a reload keeps it" a matter of keeping the Map.
 */
import { describe, it, expect } from 'vitest';
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import {
  captureReturn, keepDestination, peekDestination, takeDestination, forgetDestination, DESTINATION_MAX_AGE_MS,
} from '../pending-destination';
import { leaveKeepingDestination } from '../leave';

type MapStorage = HandoffStorage & { map: Map<string, string> };

function mapStorage(): MapStorage {
  const map: Map<string, string> = new Map<string, string>();
  return {
    map,
    getItem: (k: string): string | null => map.get(k) ?? null,
    setItem: (k: string, v: string): void => { map.set(k, v); },
    removeItem: (k: string): void => { map.delete(k); },
  };
}

const T0: number = 1_766_400_000_000;

describe('the pending destination', () => {
  it('is kept, survives a reload, and is taken once', () => {
    const storage: MapStorage = mapStorage();
    expect(keepDestination('/messages?peer=7', storage, T0)).toBe(true);
    expect(peekDestination(storage, T0 + 1)).toBe('/messages?peer=7');
    expect(takeDestination(storage, T0 + 2)).toBe('/messages?peer=7');
    expect(takeDestination(storage, T0 + 3)).toBeNull();
  });

  it('refuses anything that is not a destination, going in', () => {
    const storage: MapStorage = mapStorage();
    for (const bad of ['//evil.example', 'https://evil.example/workspace', '/connect', '/', 'javascript:alert(1)', '/files']) {
      expect(keepDestination(bad, storage, T0), bad).toBe(false);
    }
    expect(storage.map.size).toBe(0);
  });

  it('refuses a tampered value coming out', () => {
    const storage: MapStorage = mapStorage();
    keepDestination('/workspace', storage, T0);
    const key: string = [...storage.map.keys()][0];
    storage.setItem(key, `${T0}\n//evil.example`);
    expect(takeDestination(storage, T0 + 1)).toBeNull();
    storage.setItem(key, 'not a record');
    expect(takeDestination(storage, T0 + 1)).toBeNull();
  });

  it('is dropped once stale', () => {
    const storage: MapStorage = mapStorage();
    keepDestination('/directory', storage, T0);
    expect(takeDestination(storage, T0 + DESTINATION_MAX_AGE_MS + 1)).toBeNull();
    expect(storage.map.size).toBe(0);
  });

  it('is forgotten on sign-out', () => {
    const storage: MapStorage = mapStorage();
    keepDestination('/directory', storage, T0);
    forgetDestination(storage);
    expect(peekDestination(storage, T0)).toBeNull();
  });
});

describe('?continue=', () => {
  it('keeps a destination and takes only its own key out of the address', () => {
    const storage: MapStorage = mapStorage();
    let search: string | null = null;
    captureReturn(`?continue=${encodeURIComponent('/groups/g-1?x=1')}&keep=1`, storage, (s: string) => { search = s; }, T0);
    expect(search).toBe('keep=1');
    expect(takeDestination(storage, T0)).toBe('/groups/g-1?x=1');
  });

  it.each(['//evil.example', 'https://evil.example', '/\\evil.example', '%2F%2Fevil.example', 'javascript:alert(1)', '/connect'])(
    'drops %s and still cleans the address',
    (value: string) => {
      const storage: MapStorage = mapStorage();
      let search: string | null = null;
      captureReturn(`?continue=${encodeURIComponent(value)}`, storage, (s: string) => { search = s; }, T0);
      expect(search).toBe('');
      expect(takeDestination(storage, T0)).toBeNull();
    },
  );

  it('ignores an address without one', () => {
    const storage: MapStorage = mapStorage();
    let called: boolean = false;
    captureReturn('?account=alice', storage, () => { called = true; }, T0);
    expect(called).toBe(false);
  });

  it('refuses two', () => {
    const storage: MapStorage = mapStorage();
    captureReturn('?continue=%2Fworkspace&continue=%2Fmessages', storage, () => {}, T0);
    expect(takeDestination(storage, T0)).toBeNull();
  });

  // Found by CI: the key was `return`, which a Sign in with Citadel link (/sign-in?...&return=<url>,
  // lib/sign-in-with-citadel/link.ts) also carries. Capturing it at boot took the link's return away.
  it("leaves a Sign in with Citadel link's `return` alone", () => {
    const storage: MapStorage = mapStorage();
    let called: boolean = false;
    captureReturn(`?client=c&state=s&return=${encodeURIComponent('https://rp.example/cb')}`, storage, () => { called = true; }, T0);
    expect(called).toBe(false);
    expect(takeDestination(storage, T0)).toBeNull();
  });
});

describe('leaving for sign-in', () => {
  it('keeps where the visitor was, then goes', () => {
    const storage: MapStorage = mapStorage();
    const went: string[] = [];
    leaveKeepingDestination({ pathname: '/settings/privacy', search: '?tab=2' }, '/connect', (p: string) => went.push(p), storage, T0);
    expect(went).toEqual(['/connect']);
    expect(takeDestination(storage, T0)).toBe('/settings/privacy?tab=2');
  });

  it('keeps nothing for a page that is not a destination, and still goes', () => {
    const storage: MapStorage = mapStorage();
    const went: string[] = [];
    leaveKeepingDestination({ pathname: '/', search: '' }, '/agent', (p: string) => went.push(p), storage, T0);
    expect(went).toEqual(['/agent']);
    expect(storage.map.size).toBe(0);
  });
});
