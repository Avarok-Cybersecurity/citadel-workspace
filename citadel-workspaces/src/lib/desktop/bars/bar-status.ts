/**
 * What a start bar says beside the windows: the time and the day in the reader's own format, a
 * running call, and the VPN. Pure: the time and the readings are handed in.
 */
import { timeOfDay } from '../time-of-day';

export interface BarClock { readonly time: string; readonly date: string; /** Both, in full, for whoever hears it. */ readonly words: string; /** The longer of the two lines, in characters: what the clock's width is reckoned from. */ readonly letters: number }

/** `locale` undefined is the reader's own. */
export function barClock(at: number, locale: string | undefined): BarClock {
  const when: Date = new Date(at);
  const time: string = timeOfDay(at, locale);
  const date: string = when.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const full: string = when.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  return { time, date, words: `${time}, ${full}`, letters: Math.max(time.length, date.length) };
}

export type VpnState = 'on' | 'reconnecting' | 'blocked';
/** Said in a word beside the shield and never by colour alone; a VPN that is simply on needs no word. */
export const VPN_WORDS: { readonly [K in VpnState]: string } = { on: 'VPN on', reconnecting: 'Reconnecting', blocked: 'VPN blocked' };
export const vpnShown = (state: VpnState): string => (state === 'on' ? '' : VPN_WORDS[state]);

/** A call this person is in: how long it has run, as the call's own clock says it (null where nobody saw it begin), and who else is in it. */
export interface CallReading { readonly elapsed: string | null; readonly with: readonly string[] }
export interface BarCall { readonly elapsed: string | null; readonly words: string }

const listed = (names: readonly string[]): string => (names.length === 0 ? '' : names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`);

export function barCall(call: CallReading): BarCall {
  const who: string = listed(call.with);
  return { elapsed: call.elapsed, words: `Call${who === '' ? '' : ` with ${who}`}${call.elapsed === null ? '' : `, ${call.elapsed}`}. Back to the call` };
}
