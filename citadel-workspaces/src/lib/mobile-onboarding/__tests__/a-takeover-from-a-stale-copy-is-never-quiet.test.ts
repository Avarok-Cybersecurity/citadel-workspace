/**
 * The claim guard (claim-guard.ts): this browser's copy of the accounts is dated by the installed
 * agent's lease in its store, which every good mirror renews. A copy whose lease lapsed long ago is
 * stale, and taking the accounts over from it is never quiet: the person is told its age and what
 * it would cost, and the choice is logged. A fresh copy, or a store the installed agent never
 * wrote, warns of nothing. Pure, but for the recorded console in the last case.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_COPY_STALE_AFTER_MS, browserCopy, givenBrowserCopy, type BrowserCopy, type CopyDating } from '../claim-guard';
import { staleCopyWarning } from '../claim-guard-words';
import { ageInWords } from '../old-copy-words';
import { browserCopyAge, chooseTheBrowser } from '../installed-agent-recovery';

const NOW: number = 1_800_000_000_000;
const dating = (over: Partial<CopyDating>): CopyDating => ({ holder: 'installed-agent', expiresAtMs: NOW, nowMs: NOW, staleAfterMs: BROWSER_COPY_STALE_AFTER_MS, ...over });
const DAY: number = 86_400_000;

afterEach(() => { vi.restoreAllMocks(); browserCopyAge.set({ kind: 'unknown' }); });

describe('this browser\'s copy of the accounts', () => {
  it('is fresh while the installed agent\'s lease runs, or lapsed only just now', () => {
    expect(browserCopy(dating({ expiresAtMs: NOW + 30_000 }))).toEqual({ kind: 'fresh' });
    expect(browserCopy(dating({ expiresAtMs: NOW - BROWSER_COPY_STALE_AFTER_MS + 1 }))).toEqual({ kind: 'fresh' });
  });

  it('is stale once that lease lapsed longer ago than the bound, by how long', () => {
    expect(browserCopy(dating({ expiresAtMs: NOW - BROWSER_COPY_STALE_AFTER_MS }))).toEqual({ kind: 'stale', lapsedAgoMs: BROWSER_COPY_STALE_AFTER_MS });
    expect(browserCopy(dating({ expiresAtMs: NOW - 21 * DAY }))).toEqual({ kind: 'stale', lapsedAgoMs: 21 * DAY });
  });

  it('is not dated where the installed agent never wrote the store, or no lease is known', () => {
    expect(browserCopy(dating({ holder: 'in-page-agent', expiresAtMs: NOW - 21 * DAY }))).toEqual({ kind: 'unknown' });
    expect(browserCopy(dating({ holder: 'none', expiresAtMs: null }))).toEqual({ kind: 'unknown' });
    expect(browserCopy(dating({ expiresAtMs: null }))).toEqual({ kind: 'unknown' });
  });

  it('says its age in whole days, hours or minutes', () => {
    expect(ageInWords(21 * DAY + 5_000)).toBe('21 days');
    expect(ageInWords(DAY)).toBe('1 day');
    expect(ageInWords(3 * 3_600_000 + 59_000)).toBe('3 hours');
    expect(ageInWords(5 * 60_000)).toBe('5 minutes');
    expect(ageInWords(59_000)).toBe('under a minute');
  });
});

describe('taking the accounts over from the browser\'s copy', () => {
  const STALE: BrowserCopy = { kind: 'stale', lapsedAgoMs: 21 * DAY };

  it('from a stale copy, tells the person its age and what it would cost', () => {
    expect(staleCopyWarning(STALE)).toBe('This browser’s copy of your accounts was last brought up to date 21 days ago. Contacts and messages from the Citadel Agent since then are not in it, and could be replaced by it.');
  });

  it('from a copy the browser gave away, says so however new it is, and what it would replace', () => {
    expect(staleCopyWarning(givenBrowserCopy(NOW - 3 * DAY, NOW))).toBe('This browser’s copy of your accounts is from 3 days ago. Contacts and messages added since then are missing from it. If the Citadel Agent comes back, this copy replaces its accounts, and contacts added since then can be lost.');
    // The lease it was dated by may still run.
    expect(staleCopyWarning(givenBrowserCopy(NOW + 30_000, NOW))).toContain('is from under a minute ago');
  });

  it('from a fresh or undated copy, warns of nothing', () => {
    expect(staleCopyWarning({ kind: 'fresh' })).toBeNull();
    expect(staleCopyWarning({ kind: 'unknown' })).toBeNull();
  });

  it('is logged at error when the person chooses the browser over a stale copy, and only then', () => {
    const logged: ReturnType<typeof vi.spyOn> = vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    browserCopyAge.set({ kind: 'fresh' });
    chooseTheBrowser();
    expect(logged).not.toHaveBeenCalled();
    browserCopyAge.set(STALE);
    chooseTheBrowser();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0][0])).toContain(`${21 * 24 * 60} minutes ago`);
    browserCopyAge.set({ kind: 'given', lapsedAgoMs: 0 });
    chooseTheBrowser();
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
