/** The clock, a running call and the VPN, as a start bar says them. The time and the locale are handed in. */
import { describe, expect, it } from 'vitest';
import { barCall, barClock, vpnShown, VPN_WORDS } from '../bar-status';

const AT: number = new Date(2027, 0, 1, 14, 30).getTime();

describe('the clock', () => {
  it('says the time and the day in the reader\'s own format', () => {
    expect(barClock(AT, 'en-US')).toMatchObject({ time: '2:30 PM', date: 'Fri, Jan 1', words: '2:30 PM, Friday, January 1' });
    expect(barClock(AT, 'de-DE')).toMatchObject({ time: '14:30', date: 'Fr., 1. Jan.', words: '14:30, Freitag, 1. Januar' });
  });
  it('is measured by its longer line', () => expect(barClock(AT, 'en-US').letters).toBe(10));
});

describe('a call', () => {
  it('says how long it has run and who it is with', () => {
    expect(barCall({ elapsed: '12:48', with: ['Mara', 'Jon'] })).toEqual({ elapsed: '12:48', words: 'Call with Mara and Jon, 12:48. Back to the call' });
    expect(barCall({ elapsed: '1:02:05', with: [] }).words).toBe('Call, 1:02:05. Back to the call');
    expect(barCall({ elapsed: '0:00', with: ['A', 'B', 'C', 'D'] }).words).toBe('Call with A, B and 2 more, 0:00. Back to the call');
  });
  it('says no time for a call nobody here saw begin', () => {
    expect(barCall({ elapsed: null, with: ['Mara'] })).toEqual({ elapsed: null, words: 'Call with Mara. Back to the call' });
  });
});

describe('the VPN', () => {
  it('says trouble in a word beside its shield, and nothing beside it while it is simply on', () => {
    expect([vpnShown('on'), vpnShown('reconnecting'), vpnShown('blocked')]).toEqual(['', 'Reconnecting', 'VPN blocked']);
    expect(VPN_WORDS.on).toBe('VPN on');
  });
});
