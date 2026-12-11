/**
 * Each calendar source's colour (lib/calendar/sources), as the classes its chips, dots and legend
 * swatches draw with, over the `--calendar-*` tokens in calendar.css (a value per theme): a solid edge
 * and a pale wash of the same colour (`--calendar-wash-*`), solid too, so what is behind never greys it. Written out whole so Tailwind sees every class.
 * Colour is never the only signal: a chip's words say where it comes from, and the legend names
 * every colour.
 */
import type { Tint } from '@/lib/calendar/sources/calendar-sources';

export const TINT_CHIP: Readonly<Record<Tint, string>> = {
  violet: 'border-calendar-violet bg-calendar-wash-violet',
  sky: 'border-calendar-sky bg-calendar-wash-sky',
  emerald: 'border-calendar-emerald bg-calendar-wash-emerald',
  amber: 'border-calendar-amber bg-calendar-wash-amber',
  rose: 'border-calendar-rose bg-calendar-wash-rose',
  teal: 'border-calendar-teal bg-calendar-wash-teal',
  orange: 'border-calendar-orange bg-calendar-wash-orange',
  indigo: 'border-calendar-indigo bg-calendar-wash-indigo',
};

export const TINT_DOT: Readonly<Record<Tint, string>> = {
  violet: 'bg-calendar-violet',
  sky: 'bg-calendar-sky',
  emerald: 'bg-calendar-emerald',
  amber: 'bg-calendar-amber',
  rose: 'bg-calendar-rose',
  teal: 'bg-calendar-teal',
  orange: 'bg-calendar-orange',
  indigo: 'bg-calendar-indigo',
};

/** A filter button's border when its source is shown. */
export const TINT_RING: Readonly<Record<Tint, string>> = {
  violet: 'border-calendar-violet',
  sky: 'border-calendar-sky',
  emerald: 'border-calendar-emerald',
  amber: 'border-calendar-amber',
  rose: 'border-calendar-rose',
  teal: 'border-calendar-teal',
  orange: 'border-calendar-orange',
  indigo: 'border-calendar-indigo',
};
