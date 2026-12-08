/**
 * The Calendar's home in a real browser engine: the guide ("What would you like to do?") folds and
 * remembers it on this device, each of its paths runs to the end and Back steps back; the calendar
 * opens on its page and shows everything the member can see, each calendar in its own colour and
 * each able to be hidden; and the marketplace adds the shipped Calendar at every place it offers.
 * Every state fits at 390px and on a desktop with 44px targets and is axe clean at rest. Serves the
 * real components, the shipped engine and the kernel's contract fake through lib/polish-harness.
 */
import { runChecks } from './lib/polish-harness/run-checks.mjs';
import { CALENDAR_GUIDE_CHECKS } from './lib/polish-harness/checks-calendar-guide.mjs';
import { CALENDAR_SHOWING_CHECKS } from './lib/polish-harness/checks-calendar-showing.mjs';
import { CALENDAR_CHAT_CHECKS } from './lib/polish-harness/checks-calendar-chat.mjs';
import { CALENDAR_COLUMN_CHECKS } from './lib/polish-harness/checks-calendar-column.mjs';

const only = process.env.CALENDAR_CHECKS?.split(',');
const all = { ...CALENDAR_GUIDE_CHECKS, ...CALENDAR_SHOWING_CHECKS, ...CALENDAR_CHAT_CHECKS, ...CALENDAR_COLUMN_CHECKS };
process.exit(await runChecks(only === undefined ? all : Object.fromEntries(only.map((n) => { if (!all[n]) throw new Error(`no check ${n}`); return [n, all[n]]; }))));
