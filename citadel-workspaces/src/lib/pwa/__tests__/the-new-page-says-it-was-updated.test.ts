/**
 * "Updated to the latest version" is said on the page an update reloads into only when that page
 * is a newer build than the one that reloaded (lib/pwa/updated-mark.ts): a reload that landed on
 * the same build claims nothing, and the mark is read once. A Map stands in for session storage.
 */
import { describe, expect, it } from 'vitest';
import { markReloadingFrom, takeUpdatedFrom, UPDATED_FROM_KEY } from '../updated-mark';
import type { HandoffStorage } from '@/lib/chat/draft-handoff';

function storage(): HandoffStorage & { map: Map<string, string> } {
  const map: Map<string, string> = new Map<string, string>();
  return { map, getItem: (k: string): string | null => map.get(k) ?? null, setItem: (k: string, v: string): void => { map.set(k, v); }, removeItem: (k: string): void => { map.delete(k); } };
}

describe('the updated pill’s mark', () => {
  it('says it on a newer build, once', () => {
    const s: ReturnType<typeof storage> = storage();
    markReloadingFrom(s, 100);
    expect(takeUpdatedFrom(s, 101)).toBe(true);
    expect(s.map.has(UPDATED_FROM_KEY)).toBe(false);
    expect(takeUpdatedFrom(s, 101)).toBe(false);
  });

  it('claims nothing when the reload landed on the same build', () => {
    const s: ReturnType<typeof storage> = storage();
    markReloadingFrom(s, 100);
    expect(takeUpdatedFrom(s, 100)).toBe(false);
  });

  it('claims nothing without a mark, or from one that is not a build number', () => {
    const s: ReturnType<typeof storage> = storage();
    expect(takeUpdatedFrom(s, 100)).toBe(false);
    s.setItem(UPDATED_FROM_KEY, 'soon');
    expect(takeUpdatedFrom(s, 100)).toBe(false);
  });
});
