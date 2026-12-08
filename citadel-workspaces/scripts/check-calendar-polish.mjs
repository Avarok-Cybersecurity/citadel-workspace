/**
 * The Calendar's finer points in a real engine (checks-calendar-polish.mjs): a custom length set by
 * keyboard, a half-hour event's name inside its box, right-click to add at a time, an event's
 * popover beside its chip; and, with motion on, Find a time's step 4 sliding in without widening
 * what holds it. Desktop and phone, light and dark.
 */
import { runChecks, runMatrix } from './lib/polish-harness/run-checks.mjs';
import { CALENDAR_MOTION_CHECKS, CALENDAR_POLISH_CHECKS } from './lib/polish-harness/checks-calendar-polish.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const pick = (all) => {
  const only = process.env.CALENDAR_CHECKS?.split(',');
  return only === undefined ? all : Object.fromEntries(Object.entries(all).filter(([n]) => only.includes(n)));
};
const still = await runChecks(pick(CALENDAR_POLISH_CHECKS));
const moving = await runMatrix(pick(CALENDAR_MOTION_CHECKS), { viewports: VIEWPORTS, motions: [{ name: 'full', reducedMotion: 'no-preference', tier: 'full' }] });
process.exit(still || moving);
