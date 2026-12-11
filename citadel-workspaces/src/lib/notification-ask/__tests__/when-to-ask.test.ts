/**
 * When the workspace asks to turn notifications on, and what it says when asking cannot help:
 * once at the start, never again after "Not now" but for one small reminder days later, and never
 * a button the browser would ignore.
 */
import { describe, expect, it } from 'vitest';
import { askStep, REMIND_AFTER_MS, type AskFacts } from '../ask-rule';
import { afterNotNow, afterPermission, parseAskRecord, recordFromPhoneOnboarding, type AskRecord } from '../ask-record';

const NOW: number = 1_800_000_000_000;

function facts(over: Partial<AskFacts> = {}): AskFacts {
  return { ready: true, permission: 'default', support: 'supported', agent: 'silent', record: { state: 'not-asked' }, held: false, now: NOW, ...over };
}
const later = (at: number): AskRecord => ({ state: 'later', at });

describe('the first question', () => {
  it('is asked in full as soon as the workspace is ready', () => {
    expect(askStep(facts())).toEqual({ show: 'ask', size: 'full' });
  });

  it('waits for the record, and for whatever else the first run puts up', () => {
    expect(askStep(facts({ record: null }))).toEqual({ show: 'nothing' });
    expect(askStep(facts({ ready: false }))).toEqual({ show: 'nothing' });
  });

  it('is not put to someone whose agent already tells them, nor before that is known', () => {
    expect(askStep(facts({ agent: 'notifies' }))).toEqual({ show: 'nothing' });
    expect(askStep(facts({ agent: 'unknown' }))).toEqual({ show: 'nothing' });
  });

  it('is put to an agent user whose agent shows nothing (Windows, Linux)', () => {
    expect(askStep(facts({ agent: 'silent' }))).toEqual({ show: 'ask', size: 'full' });
  });

  it('is not asked once allowed', () => {
    expect(askStep(facts({ permission: 'granted' }))).toEqual({ show: 'nothing' });
  });
});

describe('after "Not now"', () => {
  it('is not asked again, however long ago, when nothing has been missed', () => {
    for (const at of [NOW, NOW - REMIND_AFTER_MS, NOW - 100 * REMIND_AFTER_MS]) {
      expect(askStep(facts({ record: later(at) }))).toEqual({ show: 'nothing' });
    }
  });

  it('is not asked again in the first days, even when something was missed', () => {
    expect(askStep(facts({ record: later(NOW - REMIND_AFTER_MS + 1), held: true }))).toEqual({ show: 'nothing' });
  });

  it('gets one small reminder, days later, once something was missed', () => {
    expect(askStep(facts({ record: later(NOW - REMIND_AFTER_MS), held: true }))).toEqual({ show: 'ask', size: 'reminder' });
  });

  it('never asks a third time', () => {
    const first: AskRecord = afterNotNow({ state: 'not-asked' }, NOW);
    expect(first).toEqual(later(NOW));
    const second: AskRecord = afterNotNow(first, NOW + REMIND_AFTER_MS);
    expect(second).toEqual({ state: 'done' });
    expect(askStep(facts({ record: second, held: true, now: NOW + 100 * REMIND_AFTER_MS }))).toEqual({ show: 'nothing' });
  });
});

describe('where the browser cannot be asked', () => {
  it('explains how to unblock, with no question', () => {
    expect(askStep(facts({ permission: 'denied', support: 'denied' }))).toEqual({ show: 'blocked', size: 'full' });
  });

  it('gives the Home Screen steps in an iPhone browser tab, whatever the missing API says', () => {
    expect(askStep(facts({ permission: 'unsupported', support: 'ios-needs-home-screen' }))).toEqual({ show: 'home-screen', size: 'full' });
  });

  it('does not interrupt where nothing can be done', () => {
    expect(askStep(facts({ permission: 'unsupported', support: 'unsupported' }))).toEqual({ show: 'nothing' });
    expect(askStep(facts({ permission: 'unsupported', support: 'ios-too-old' }))).toEqual({ show: 'nothing' });
  });

  it('still asks where only push is missing: notifications work while Citadel is open', () => {
    expect(askStep(facts({ support: 'unsupported' }))).toEqual({ show: 'ask', size: 'full' });
  });
});

describe('the record', () => {
  it('takes the browser prompt\'s answer: yes and no are final, closing it is "Not now"', () => {
    expect(afterPermission({ state: 'not-asked' }, 'granted', NOW)).toEqual({ state: 'done' });
    expect(afterPermission({ state: 'not-asked' }, 'denied', NOW)).toEqual({ state: 'done' });
    expect(afterPermission({ state: 'not-asked' }, 'default', NOW)).toEqual(later(NOW));
  });

  it('reads back what it wrote and nothing else', () => {
    for (const record of [{ state: 'not-asked' }, later(5), { state: 'done' }]) expect(parseAskRecord(record)).toEqual(record);
    for (const bad of [null, 'done', {}, { state: 'later' }, { state: 'later', at: 'x' }, { state: 'other' }]) expect(parseAskRecord(bad)).toBeNull();
  });

  it('keeps the answer a phone gave before the question moved here', () => {
    expect(recordFromPhoneOnboarding({ notifications: 'skipped' }, NOW)).toEqual(later(NOW));
    expect(recordFromPhoneOnboarding({ notifications: 'denied' }, NOW)).toEqual({ state: 'done' });
    expect(recordFromPhoneOnboarding({ notifications: 'subscribed' }, NOW)).toEqual({ state: 'done' });
    // 'unsupported' was the dead button of an iPhone tab: nobody answered anything.
    for (const asked of [{ notifications: 'unsupported' }, { notifications: 'not-asked' }, {}, undefined]) {
      expect(recordFromPhoneOnboarding(asked, NOW)).toEqual({ state: 'not-asked' });
    }
  });
});
