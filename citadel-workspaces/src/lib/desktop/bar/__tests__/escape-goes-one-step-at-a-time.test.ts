/** Escape: what is open closes; then the notch offers to leave; then it leaves. */
import { describe, expect, it } from 'vitest';
import { escapeStep, NOTCH_AT_REST, notchNext, notchView, type NotchEvent, type NotchState } from '../notch-state';

const after = (...events: NotchEvent[]): NotchState => events.reduce(notchNext, NOTCH_AT_REST);

describe('Escape and the notch', () => {
  it('offers first, and leaves only while the offer stands', () => {
    expect(escapeStep(after('filled'), true, true)).toBe('hint');
    expect(escapeStep(after('filled', 'hint'), true, true)).toBe('leave');
    expect(escapeStep(after('filled', 'hint', 'unhint'), true, true)).toBe('hint');
  });
  it('closes the open notch before anything else, and that is not an offer', () => {
    expect(escapeStep(after('press'), true, true)).toBe('close');
    expect(escapeStep(after('press', 'close'), true, true)).toBe('hint');
  });
  it('does nothing in a tab with nothing open', () => {
    expect(escapeStep(NOTCH_AT_REST, false, true)).toBe('nothing');
    expect(escapeStep(after('hint', 'unfilled'), false, true)).toBe('nothing');
  });
  it('grows for a pointer, the keyboard and the first moment of full screen, where there is room', () => {
    expect([notchView(NOTCH_AT_REST, true), notchView(after('near'), true), notchView(after('near'), false), notchView(after('near', 'away'), true)]).toEqual(['rest', 'grown', 'rest', 'rest']);
    // Safari gives no pressed button the keyboard: leaving it takes nothing from the pointer that is still there.
    expect([notchView(after('reached'), true), notchView(after('reached', 'left'), true), notchView(after('near', 'reached', 'left'), true)]).toEqual(['grown', 'rest', 'grown']);
    expect([notchView(after('filled'), true), notchView(after('filled', 'announced'), true)]).toEqual(['grown', 'rest']);
    expect([notchView(after('press'), false), notchView(after('press', 'press'), false), notchView(after('press', 'hint'), true)]).toEqual(['menu', 'rest', 'hint']);
  });
  it('leaves at the first press where the browser would leave at it, and promises no second', () => {
    expect(escapeStep(after('filled'), true, false)).toBe('leave');
    expect(escapeStep(after('press'), true, false)).toBe('close');
  });
});
