/** "Custom…" in Find a time (CustomLengthDialog.tsx): whole hours and minutes, five minutes to a working day. */
import { describe, expect, it } from 'vitest';
import { CUSTOM_LENGTH, checkLength, lengthWords } from '../guide/guide-length';

describe('a custom length', () => {
  it('takes hours and minutes, either left empty', () => {
    expect(checkLength('1', '15')).toEqual({ ok: true, minutes: 75 });
    expect(checkLength('', '45')).toEqual({ ok: true, minutes: 45 });
    expect(checkLength('2', '')).toEqual({ ok: true, minutes: 120 });
  });

  it('holds the bounds exactly', () => {
    expect(checkLength('0', String(CUSTOM_LENGTH.min))).toEqual({ ok: true, minutes: CUSTOM_LENGTH.min });
    expect(checkLength('0', String(CUSTOM_LENGTH.min - 1)).ok).toBe(false);
    expect(checkLength('9', '0')).toEqual({ ok: true, minutes: CUSTOM_LENGTH.max });
    expect(checkLength('9', '5')).toEqual({ ok: false, why: 'It can be at most 9 hours, the length of a working day.' });
  });

  it('refuses what is not a whole, non-negative number, and minutes past 59', () => {
    expect(checkLength('1.5', '0').ok).toBe(false);
    expect(checkLength('-1', '30').ok).toBe(false);
    expect(checkLength('x', '0').ok).toBe(false);
    expect(checkLength('0', '60')).toEqual({ ok: false, why: 'Minutes go up to 59; add an hour instead.' });
    expect(checkLength('', '')).toEqual({ ok: false, why: 'It needs to be at least 5 minutes.' });
  });

  it('is said in words', () => {
    expect(lengthWords(30)).toBe('Half an hour');
    expect(lengthWords(60)).toBe('An hour');
    expect(lengthWords(75)).toBe('1 hour 15 minutes');
    expect(lengthWords(45)).toBe('45 minutes');
    expect(lengthWords(120)).toBe('2 hours');
  });
});
