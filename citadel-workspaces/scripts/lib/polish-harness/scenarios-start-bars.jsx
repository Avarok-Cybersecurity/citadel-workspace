/**
 * The start bars, on the desktop's own stage (scenarios-desktop.jsx): the address says which look
 * (`look`), which bar (`bar`), and what the computer is doing (`call`, `vpn`). What a scenario
 * adds is what stands in the bar: the windows in each state they can be in, how many there are,
 * how many desktops, what is suspended.
 */
import { FILES_ENTRY } from '@/components/desktop/desk-entries';
import { suspendedOn } from './desktop-stage-suspended.jsx';
import { APPS, Stage } from './scenarios-desktop.jsx';

/** @typedef {import('@/lib/desktop/window-types').DeskAction} DeskAction */
const [CALENDAR, KANBAN, , INCIDENTS, WHITEBOARD] = APPS;
const appId = (/** @type {import('@/components/desktop/desk-entries').DeskEntry} */ entry) => (entry.app.kind === 'app' ? entry.app.appId : '');
/** @param {number} id @param {import('@/lib/desktop/window-types').Rect} rect @returns {DeskAction} */
const at = (id, rect) => ({ kind: 'resize', id, rect });
/**
 * Five windows in every state a window can be in: two of one app (1 and 3), one that asks a name
 * for a new file (4), one put away (5), and the one in front (1).
 * @type {DeskAction[]}
 */
const EVERY_STATE = [at(1, { x: 300, y: 40, w: 700, h: 500 }), at(2, { x: 130, y: 10, w: 640, h: 460 }), at(3, { x: 60, y: 90, w: 420, h: 300 }), at(4, { x: 560, y: 120, w: 420, h: 300 }), { kind: 'minimise', id: 5 }, { kind: 'focus', id: 1 }];
const FIVE = [KANBAN, INCIDENTS, KANBAN, CALENDAR, WHITEBOARD];
/** Fourteen windows of five apps, as a long day leaves them. */
const FOURTEEN = Array.from({ length: 14 }, (_, i) => [KANBAN, INCIDENTS, CALENDAR, WHITEBOARD, FILES_ENTRY][i % 5]);
const TWO_SUSPENDED = suspendedOn(appId(CALENDAR)).slice(0, 2);
const SIX_SUSPENDED = suspendedOn(appId(CALENDAR)).slice(0, 6);

export const START_BAR_SCENARIOS = {
  /** The approved stage: five windows, three desktops, two suspended. */
  'bar-day': () => <Stage open={FIVE} then={EVERY_STATE} asks={[4]} desks={3} suspended={TWO_SUSPENDED} />,
  /** The same day with no window asking: a phone shows the asking window's sheet over everything, the foot included. */
  'bar-day-quiet': () => <Stage open={FIVE} then={EVERY_STATE} desks={3} suspended={TWO_SUSPENDED} />,
  /** The window in front asks a name for a new file: its sheet is the one thing to answer, in the window or from a phone's foot. */
  'bar-asking': () => <Stage open={[KANBAN]} then={[at(1, { x: 240, y: 20, w: 700, h: 500 })]} asks={[1]} desks={1} />,
  'bar-empty': () => <Stage open={[]} desks={1} />,
  /** One window and one suspended app: room to spare, and on a phone the suspended app's own box. */
  'bar-one-window': () => <Stage open={[KANBAN]} then={[at(1, { x: 240, y: 20, w: 700, h: 500 })]} desks={3} suspended={TWO_SUSPENDED.slice(0, 1)} />,
  'bar-maximised': () => <Stage open={FIVE} then={[...EVERY_STATE, { kind: 'toggle-maximise', id: 1 }]} asks={[4]} desks={3} suspended={TWO_SUSPENDED} />,
  'bar-tasks': () => <Stage open={FIVE} then={[...EVERY_STATE, { kind: 'task', id: 2, to: 'new' }, { kind: 'task', id: 4, to: 1 }, { kind: 'name-task', task: 1, name: 'Quarter close' }, { kind: 'focus', id: 1 }]} desks={3} />,
  /** The fullest a bar gets: fourteen windows, five desktops, six suspended. */
  'bar-full': () => <Stage open={FOURTEEN} then={[{ kind: 'minimise', id: 3 }, { kind: 'minimise', id: 9 }, { kind: 'focus', id: 6 }]} asks={[11]} desks={5} suspended={SIX_SUSPENDED} />,
};
