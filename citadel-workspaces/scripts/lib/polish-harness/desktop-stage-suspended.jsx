/** The windows of a scenario's desktop as what is in them has them, and the apps suspended on it: the shipped rules over made-up entries. */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppWindows } from '@/lib/desktop/app-window/app-window';
import { cardOf } from '@/lib/desktop/suspended/suspended';

/** @typedef {import('@/lib/desktop/suspended/suspended').SuspendedEntry} SuspendedEntry */
const AT = new Date(2027, 0, 1, 9, 12).getTime();
/** @param {string} id @param {string} appId @param {string} title @param {string} tooltip @param {Partial<SuspendedEntry>} over @returns {SuspendedEntry} */
const left = (id, appId, title, tooltip, over = {}) => ({ id, place: { desk: 'room', id: 90 }, appId, appName: 'Calendar', appVersion: '1.0.0', file: null, title, tooltip, kept: { version: 1, bytes: new Uint8Array() }, at: AT, rect: { x: 60, y: 40, w: 480, h: 320 }, mode: 'normal', trouble: null, ...over });

/** One of each thing a card can say. @param {string} appId */
export const suspendedOn = (appId) => [
  left('plain', appId, 'Sprint board', '2 cards moved, not sent yet'), left('late', appId, 'Hiring', '', { trouble: 'late' }), left('crashed', appId, 'Roadmap with a long name that does not fit', '1 card open', { trouble: 'crashed' }),
  left('unreadable', appId, 'Retro', '3 lines not saved', { trouble: 'unreadable' }), left('updated', appId, 'Minutes', '', { appVersion: '0.9.0' }), left('gone', 'com.acme.gone', 'Untitled', '3 lines not saved', { appName: 'Notepad' }),
  left('more-1', appId, 'Shopping', '6 lines not saved'), left('more-2', appId, 'Alarm', 'Set for 07:00'), left('more-3', appId, 'Supplies', ''),
];

/**
 * `asks`: the windows, of `windows`, that ask a name for a new file (AppWindow.ask, as an app that saves does).
 * @param {{ asks: readonly number[], windows: readonly import('@/lib/desktop/window-types').DeskWindow[], entries: readonly SuspendedEntry[], entryFor: (app: import('@/lib/desktop/window-types').WindowApp) => import('@/components/desktop/desk-entries').DeskEntry, dispatch: (action: import('@/lib/desktop/window-types').DeskAction) => void }} props
 */
export function useStageWindows({ entries, entryFor, dispatch, asks, windows: open }) {
  const windows = useMemo(() => new AppWindows({ suspended: null, close: ({ id }) => dispatch({ kind: 'close', id }), another: () => undefined, say: () => undefined }), []); // eslint-disable-line react-hooks/exhaustive-deps -- one for the scenario's life
  useSyncExternalStore(windows.subscribe, windows.snapshot);
  const [there, setThere] = useState(entries);
  const windowIn = (/** @type {import('@/lib/desktop/window-types').DeskWindow} */ win, /** @type {string} */ desk) => windows.of(`${desk}#${win.id}`, { place: { desk, id: win.id }, title: entryFor(win.app).name, rect: win.rect, mode: win.mode, file: null });
  useEffect(() => { open.filter((win) => asks.includes(win.id)).forEach((win) => { void windowIn(win, 'room').ask({ name: 'Quarterly plan', extension: 'note', bytes: new Uint8Array() }); }); }, [asks]); // eslint-disable-line react-hooks/exhaustive-deps -- asked once, when the scenario's windows are there
  const drop = (/** @type {SuspendedEntry} */ entry) => setThere((all) => all.filter((e) => e.id !== entry.id));
  // `stage:suspend` (detail: a window's id) suspends that window now, as the desktop does to an app left alone: its window goes and it is listed, the newest first.
  useEffect(() => {
    const on = (/** @type {Event} */ event) => {
      const win = open.find((w) => w.id === /** @type {CustomEvent<number>} */ (event).detail);
      if (win === undefined || win.app.kind !== 'app') return;
      const { appId } = win.app;
      const title = entryFor(win.app).name;
      dispatch({ kind: 'close', id: win.id });
      setThere((all) => [left(`later-${win.id}`, appId, title, '', { place: { desk: 'room', id: win.id } }), ...all]);
    };
    window.addEventListener('stage:suspend', on);
    return () => window.removeEventListener('stage:suspend', on);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- the windows there are now
  return {
    windowIn,
    saveHome: () => null,
    suspended: {
      boxes: there.map((entry) => ({ entry, app: { ...entryFor({ kind: 'app', appId: entry.appId }), name: entry.title }, card: cardOf(entry, { versions: entry.id === 'gone' ? [] : ['1.0.0'] }) })), back: null,
      resume: (/** @type {SuspendedEntry} */ entry) => { drop(entry); dispatch({ kind: 'open', app: { kind: 'app', appId: entry.appId }, reuse: false }); },
      drop, save: () => undefined, install: () => undefined,
    },
  };
}
