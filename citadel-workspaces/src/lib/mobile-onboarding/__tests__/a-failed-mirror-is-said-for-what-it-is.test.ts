/**
 * Which notice a failed mirror gets (mirror-notice.ts): the update's words only while an update is
 * in flight, and then at once; any other failure plainly, and only once it has lasted the grace.
 * The update's words on an unrelated failure would be false, so each case has its control. Pure.
 */
import { describe, expect, it } from 'vitest';
import { mirrorNotice, updateInFlight, type MirrorNoticeFacts } from '../mirror-notice';

const GRACE: number = 20_000;
const WINDOW: number = 120_000;
const facts = (over: Partial<MirrorNoticeFacts>): MirrorNoticeFacts => ({ failing: true, failingSinceMs: 1_000, updateInFlight: false, updateBannerShown: false, pageOutdated: false, nowMs: 1_000, graceMs: GRACE, updateWindowMs: WINDOW, ...over });

describe('a mirror that fails', () => {
  it('while an update is in flight, is said as the update, at once', () => {
    expect(mirrorNotice(facts({ updateInFlight: true }))).toBe('update-landing');
    expect(mirrorNotice(facts({ updateInFlight: true, nowMs: 1_000 + WINDOW - 1 }))).toBe('update-landing');
  });

  it('for longer than an update takes, is no longer put down to one, whatever else is true', () => {
    expect(mirrorNotice(facts({ updateInFlight: true, nowMs: 1_000 + WINDOW }))).toBe('not-copying');
    expect(mirrorNotice(facts({ updateInFlight: true, nowMs: 1_000 + WINDOW * 50 }))).toBe('not-copying');
  });

  it('with no update behind it, is never said as one: nothing within the grace, then the plain notice', () => {
    expect(mirrorNotice(facts({ nowMs: 1_000 + GRACE - 1 }))).toBe('none');
    expect(mirrorNotice(facts({ nowMs: 1_000 + GRACE }))).toBe('not-copying');
    expect(mirrorNotice(facts({ nowMs: 1_000 + GRACE * 100 }))).toBe('not-copying');
  });

  it('refused because this page is too old, asks for a reload, unless an update is about to do it', () => {
    expect(mirrorNotice(facts({ pageOutdated: true, nowMs: 1_000 + GRACE }))).toBe('page-outdated');
    expect(mirrorNotice(facts({ pageOutdated: true, updateInFlight: true, nowMs: 1_000 + GRACE }))).toBe('update-landing');
  });

  it('is nothing once a mirror lands, update or not', () => {
    expect(mirrorNotice(facts({ failing: false, failingSinceMs: null, updateInFlight: true }))).toBe('none');
    expect(mirrorNotice(facts({ failing: false, failingSinceMs: null, nowMs: 1_000 + GRACE }))).toBe('none');
  });

  // One notice at a time: the update banner is already saying the update, with its own button.
  it('is not said beside the update banner, in either words', () => {
    expect(mirrorNotice(facts({ updateInFlight: true, updateBannerShown: true }))).toBe('none');
    expect(mirrorNotice(facts({ updateBannerShown: true, nowMs: 1_000 + GRACE * 100 }))).toBe('none');
  });

  it('whose start is not known yet waits, rather than be said early', () => {
    expect(mirrorNotice(facts({ failingSinceMs: null, nowMs: 1_000 + GRACE }))).toBe('none');
  });
});

describe('an update in flight', () => {
  it('is the agent being replaced, the press running, or the two sides built from different types', () => {
    expect(updateInFlight({ restarting: true, pressRunning: false, mismatch: false })).toBe(true);
    expect(updateInFlight({ restarting: false, pressRunning: true, mismatch: false })).toBe(true);
    expect(updateInFlight({ restarting: false, pressRunning: false, mismatch: true })).toBe(true);
  });

  it('is none of them otherwise', () => {
    expect(updateInFlight({ restarting: false, pressRunning: false, mismatch: false })).toBe(false);
  });
});
