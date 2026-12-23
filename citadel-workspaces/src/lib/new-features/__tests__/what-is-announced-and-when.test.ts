/**
 * What the new-features modal shows, decided with no I/O: nothing until every unshown feature has
 * said whether it is due, then the due ones in registry order. And when it may ask at all: after
 * the terms and, on a phone, the keep-my-data step -- the same wait the notifications question has.
 */
import { describe, expect, it } from 'vitest';
import { announceStep, type FeatureDue } from '../announce';
import { earlierStepsClear } from '@/lib/first-run-steps';
import { volunteerInviteDue } from '../volunteer-invite';

const dues = (entries: Array<[string, FeatureDue]>): ReadonlyMap<string, FeatureDue> => new Map(entries);

describe('the modal waits for every feature, then shows the due ones in order', () => {
  it('waits while any feature is still checking, or has not reported', () => {
    expect(announceStep(['a', 'b'], dues([['a', 'due'], ['b', 'checking']]))).toEqual({ show: 'wait' });
    expect(announceStep(['a', 'b'], dues([['a', 'due']]))).toEqual({ show: 'wait' });
  });

  it('shows the due ones, in registry order, whatever order they reported in', () => {
    expect(announceStep(['a', 'b', 'c'], dues([['c', 'due'], ['b', 'not-due'], ['a', 'due']]))).toEqual({ show: 'slides', ids: ['a', 'c'] });
  });

  it('shows nothing when none is due, or there is nothing unshown', () => {
    expect(announceStep(['a'], dues([['a', 'not-due']]))).toEqual({ show: 'nothing' });
    expect(announceStep([], dues([]))).toEqual({ show: 'nothing' });
  });
});

describe('it asks after the terms and the phone step, like the notifications question', () => {
  it('needs the terms clear', () => {
    expect(earlierStepsClear('checking', 'clear', false)).toBe(false);
    expect(earlierStepsClear('showing', 'clear', false)).toBe(false);
    expect(earlierStepsClear('clear', 'checking', false)).toBe(true);
  });

  it('on a phone, needs the keep-my-data step clear too', () => {
    expect(earlierStepsClear('clear', 'checking', true)).toBe(false);
    expect(earlierStepsClear('clear', 'showing', true)).toBe(false);
    expect(earlierStepsClear('clear', 'clear', true)).toBe(true);
  });
});

describe('the volunteer invitation is due only to a member who could say yes and has not', () => {
  it('is due when the agent can volunteer and Volunteer Mode is off', () => {
    expect(volunteerInviteDue({ canVolunteer: true, enabled: false })).toBe(true);
  });

  it('is not due when already volunteering, or when this agent cannot forward', () => {
    expect(volunteerInviteDue({ canVolunteer: true, enabled: true })).toBe(false);
    expect(volunteerInviteDue({ canVolunteer: false, enabled: false })).toBe(false);
  });
});
