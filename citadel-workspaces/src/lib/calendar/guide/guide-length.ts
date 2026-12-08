/**
 * How long a guided event lasts: the three lengths offered as choices, and the bounds of one the
 * member sets themselves ("Custom…"). The longest is the working day a meeting is looked for in
 * (WORKING_DAY): a meeting longer than that can never be offered a free start, so allowing it
 * would only lead to "Nothing is free then". The shortest, 5 minutes, is the shortest meeting worth
 * finding a common free time for; any whole minute above it is taken. Its fields start at 45 minutes: someone who wanted half an hour or an hour
 * had those choices, so the window opens between them. Pure.
 */
import { WORKING_DAY } from './guide-actions';

/** The lengths offered as choices, in minutes. */
export const LENGTHS: readonly number[] = [30, 60, 120];

export const CUSTOM_LENGTH: Readonly<{ min: number; max: number; start: number }> = { min: 5, max: WORKING_DAY.to - WORKING_DAY.from, start: 45 };

export type LengthCheck = { readonly ok: true; readonly minutes: number } | { readonly ok: false; readonly why: string };

const hoursAndMinutes = (m: number): string => {
  const h: number = Math.floor(m / 60);
  const rest: number = m % 60;
  const hours: string = h === 0 ? '' : h === 1 ? '1 hour' : `${h} hours`;
  const minutes: string = rest === 0 ? '' : rest === 1 ? '1 minute' : `${rest} minutes`;
  return [hours, minutes].filter((p: string) => p !== '').join(' ');
};

/** A length in words: "Half an hour", "An hour", "1 hour 15 minutes". */
export function lengthWords(m: number): string {
  if (m === 30) return 'Half an hour';
  if (m === 60) return 'An hour';
  const words: string = hoursAndMinutes(m);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** The hours and minutes typed, as a length within CUSTOM_LENGTH, or why it is not one. Empty reads as 0. */
export function checkLength(hours: string, minutes: string): LengthCheck {
  const h: number = hours.trim() === '' ? 0 : Number(hours);
  const m: number = minutes.trim() === '' ? 0 : Number(minutes);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) return { ok: false, why: 'Use whole numbers of hours and minutes.' };
  if (m >= 60) return { ok: false, why: 'Minutes go up to 59; add an hour instead.' };
  const total: number = h * 60 + m;
  if (total < CUSTOM_LENGTH.min) return { ok: false, why: `It needs to be at least ${hoursAndMinutes(CUSTOM_LENGTH.min)}.` };
  if (total > CUSTOM_LENGTH.max) return { ok: false, why: `It can be at most ${hoursAndMinutes(CUSTOM_LENGTH.max)}, the length of a working day.` };
  return { ok: true, minutes: total };
}
