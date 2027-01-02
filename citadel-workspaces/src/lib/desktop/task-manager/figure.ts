/**
 * One figure of the Task Manager, and how it is written. A figure nobody measures is not zero: it
 * says so, and so does one that has not arrived yet. Pure.
 */
import { tableBytes } from '@/lib/format-bytes';
import { timeOfDay } from '../time-of-day';

/** `about`: an estimate. `least`: it is this much, and more that is not measured. */
export type Sign = 'exact' | 'about' | 'least';
export type Figure =
  | { readonly kind: 'is'; readonly n: number; readonly sign: Sign }
  /** Measured, but not yet. */
  | { readonly kind: 'waiting' }
  /** Nothing measures it. */
  | { readonly kind: 'unmeasured' }
  /** There is no such figure for this row. */
  | { readonly kind: 'none' }
  /** A word in the figure's place. */
  | { readonly kind: 'said'; readonly text: string };

export type Unit = 'bytes' | 'rate' | 'percent' | 'time' | 'count' | 'clock';

export const WAITING: Figure = { kind: 'waiting' };
export const UNMEASURED: Figure = { kind: 'unmeasured' };
export const NONE: Figure = { kind: 'none' };
export const is = (n: number, sign: Sign = 'exact'): Figure => ({ kind: 'is', n, sign });
export const said = (text: string): Figure => ({ kind: 'said', text });

export const NOT_MEASURED: string = 'Not measured';
/** Why there is no figure of the GPU anywhere. */
export const NO_GPU: string = 'A browser does not let a page read the GPU, and your Citadel agent does not report it yet';
export const NO_FIGURE_YET: string = 'No figure yet';
const SIGNS: Readonly<Record<Sign, string>> = { exact: '', about: '≈ ', least: '≥ ' };

const two = (n: number): string => String(n).padStart(2, '0');
function timeWords(ms: number): string {
  const s: number = Math.floor(ms / 1000);
  const [h, m]: readonly [number, number] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** A number in its unit: bytes, bytes a second, a percentage, milliseconds, how many, or wall-clock ms. */
export function inUnit(n: number, unit: Unit): string {
  switch (unit) {
    case 'bytes': return tableBytes(n);
    case 'rate': return `${tableBytes(n)}/s`;
    case 'percent': return `${n.toFixed(1)} %`;
    case 'time': return timeWords(n);
    case 'count': return String(Math.round(n));
    case 'clock': return timeOfDay(n);
  }
}

export function figureWords(figure: Figure, unit: Unit): string {
  switch (figure.kind) {
    case 'is': return `${SIGNS[figure.sign]}${inUnit(figure.n, unit)}`;
    case 'waiting': return NO_FIGURE_YET;
    case 'unmeasured': return NOT_MEASURED;
    case 'none': return '–';
    case 'said': return figure.text;
  }
}

/** The number, where there is one. */
export const numberOf = (figure: Figure): number | null => (figure.kind === 'is' ? figure.n : null);

/** What there is of them together: an estimate among them makes it one, and one that is not measured is left out and makes it "at least". */
export function sumOf(figures: readonly Figure[]): Figure {
  const known: readonly Extract<Figure, { kind: 'is' }>[] = figures.filter((f: Figure): f is Extract<Figure, { kind: 'is' }> => f.kind === 'is');
  if (known.length === 0) return figures.some((f: Figure): boolean => f.kind === 'waiting') ? WAITING : figures.some((f: Figure): boolean => f.kind === 'unmeasured') ? UNMEASURED : NONE;
  const missing: boolean = figures.some((f: Figure): boolean => f.kind === 'unmeasured') || known.some((f): boolean => f.sign === 'least');
  return is(known.reduce((all: number, f): number => all + f.n, 0), missing ? 'least' : known.some((f): boolean => f.sign === 'about') ? 'about' : 'exact');
}
