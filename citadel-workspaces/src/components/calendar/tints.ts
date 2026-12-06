/**
 * Each calendar source's colour (lib/calendar/sources), as the classes its chips, dots and legend
 * swatches draw with, over the `--calendar-*` tokens in calendar.css (a value per theme): a solid edge
 * and a soft wash of the same colour, fainter in dark, where a tenth of these bright colours took
 * the muted and red words on a chip under 4.5:1. Written out whole so Tailwind sees every class.
 * Colour is never the only signal: a chip's words say where it comes from, and the legend names
 * every colour.
 */
import type { Tint } from '@/lib/calendar/sources/calendar-sources';

export const TINT_CHIP: Readonly<Record<Tint, string>> = {
  violet: 'border-calendar-violet bg-calendar-violet/10 hover:bg-calendar-violet/20 dark:bg-calendar-violet/[0.07] dark:hover:bg-calendar-violet/[0.14]',
  sky: 'border-calendar-sky bg-calendar-sky/10 hover:bg-calendar-sky/20 dark:bg-calendar-sky/[0.07] dark:hover:bg-calendar-sky/[0.14]',
  emerald: 'border-calendar-emerald bg-calendar-emerald/10 hover:bg-calendar-emerald/20 dark:bg-calendar-emerald/[0.07] dark:hover:bg-calendar-emerald/[0.14]',
  amber: 'border-calendar-amber bg-calendar-amber/10 hover:bg-calendar-amber/20 dark:bg-calendar-amber/[0.07] dark:hover:bg-calendar-amber/[0.14]',
  rose: 'border-calendar-rose bg-calendar-rose/10 hover:bg-calendar-rose/20 dark:bg-calendar-rose/[0.07] dark:hover:bg-calendar-rose/[0.14]',
  teal: 'border-calendar-teal bg-calendar-teal/10 hover:bg-calendar-teal/20 dark:bg-calendar-teal/[0.07] dark:hover:bg-calendar-teal/[0.14]',
  orange: 'border-calendar-orange bg-calendar-orange/10 hover:bg-calendar-orange/20 dark:bg-calendar-orange/[0.07] dark:hover:bg-calendar-orange/[0.14]',
  indigo: 'border-calendar-indigo bg-calendar-indigo/10 hover:bg-calendar-indigo/20 dark:bg-calendar-indigo/[0.07] dark:hover:bg-calendar-indigo/[0.14]',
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
