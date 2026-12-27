/** Owner, 2026-12-26: a phone in a chat had the update bar, two offline rows and the notifications card at once. */
import { describe, expect, it } from 'vitest';
import { topNotice, type LinkNotice, type TopNoticeInput } from '../top-notice';

const retry: LinkNotice = { kind: 'retry', progress: { target: 'ServerLink', attempt: 5, nextAt: 31_000 } };
const update: TopNoticeInput['update'] = { kind: 'offer', page: 'stale', agent: null, required: true, auto: false };
const calm: TopNoticeInput = { online: true, justReconnected: false, update: { kind: 'none' }, link: null };

describe('the one notice above the page', () => {
  it('is nothing when all is well', () => { expect(topNotice(calm)).toEqual({ kind: 'none' }); });
  it('is offline when everything applies, with the retry as its detail and no update', () => {
    expect(topNotice({ online: false, justReconnected: false, update, link: retry })).toEqual({ kind: 'offline', detail: retry });
  });
  it('says back online for its moment, then brings the update back', () => {
    expect(topNotice({ ...calm, justReconnected: true, update }).kind).toBe('back-online');
    expect(topNotice({ ...calm, update })).toEqual({ kind: 'update', surface: update });
  });
  it('does not say back online while the server is still out of reach', () => {
    expect(topNotice({ ...calm, justReconnected: true, link: retry })).toBe(retry);
  });
  it('puts an update, which a press settles, before a retry, which nobody can hurry', () => {
    expect(topNotice({ ...calm, update, link: retry }).kind).toBe('update');
    expect(topNotice({ ...calm, link: retry })).toBe(retry);
  });
});
