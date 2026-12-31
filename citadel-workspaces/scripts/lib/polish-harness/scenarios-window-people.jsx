/**
 * Who else is in a window, in its bar: nobody, one, three, twelve and forty, people and bots, over
 * the real frames and phone desk. The people come over the relay's own messages, as they would from
 * the server (lib/desktop/people); a scenario says only how many there are.
 */
import { useMemo, useState } from 'react';
import { EMPTY_DESK } from '@/lib/desktop/window-types';
import { writeMessage } from '@/lib/desktop/people/message';
import { TitlebarTools } from '@/components/desktop/titlebar-tools';
import { keptDeskRecord } from '@/lib/desktop/desk-codec';
import { installOf } from '@/test/app-install-fixture';
import { Desks, KEY, SMALL } from './scenarios-desks.jsx';
import { APPS, Board } from './scenarios-desktop.jsx';
import { PAGE_PEOPLE } from '@/components/desktop/people/page-people';

const NAMES = ['Ada Lovelace', 'Rota', 'Grace Hopper', 'Annie Easley', 'Triage', 'Bartholomew Featherstonehaugh-Cholmondeley', 'Joan Clarke', 'Katherine Johnson', 'Mary Jackson', 'Radia Perlman', 'Barbara Liskov', 'Frances Allen'];
const BOTS = new Set(['Rota', 'Triage']);
const nameOf = (/** @type {number} */ n) => (n < NAMES.length ? NAMES[n] : `Member ${n + 1}`);
/** Everyone here comes from an install of the harness's own app. */
const HARNESS_INSTALL = 'harness-install';

/** @param {number} count @returns {import('@/components/desktop/people/people-port').PeoplePort} */
function harnessPeople(count) {
  const heard = new Set();
  const self = 7n;
  const wire = {
    self, up: () => true, onLink: () => () => undefined,
    // Asked who is here, each of them says so, as they do over the server.
    send: (/** @type {string} */ place) => { for (let n = 0; n < count; n += 1) for (const listener of heard) listener(place, BigInt(100 + n), writeMessage({ source: 'page', asks: false, beatMs: 60_000, seats: [{ install: HARNESS_INSTALL, forMs: (count - n) * 60_000 }] })); },
    onHeard: (/** @type {(place: string, from: bigint, payload: Uint8Array) => void} */ listener) => { heard.add(listener); return () => { heard.delete(listener); }; },
  };
  return {
    ...PAGE_PEOPLE,
    world: { ...PAGE_PEOPLE.world, whoIs: (cid) => { const name = nameOf(Number(cid) - 100); return { username: name.toLowerCase().replaceAll(' ', '.'), name, kind: BOTS.has(name) ? 'bot' : 'person' }; } },
    useWire: () => wire, usePresent: () => true, useMessage: () => (_cid, username) => { document.body.dataset.messaged = username; },
  };
}

const asked = () => new URLSearchParams(window.location.search);
/** One window of the app, `?w=` wide, on a desktop others can see; `?off`: on one they cannot. */
const kept = () => {
  const windows = [{ id: 1, app: APPS[1].app, rect: { x: 12, y: 16, w: Number(asked().get('w') ?? '900'), h: 420 }, mode: /** @type {const} */ ('normal'), minimised: false }];
  const share = asked().has('off') ? /** @type {const} */ ('off') : /** @type {const} */ ('read');
  return /** @type {Record<string, unknown>} */ (keptDeskRecord({ style: { id: asked().get('look') ?? 'classic', plain: false }, themes: [],
    strip: { desks: [{ id: 'room', name: 'Incident desk', place: 'room', base: 'room', temporary: false, share }], current: 'room', page: 'room', next: 1, unseen: [] },
    nodes: [{ node: 'room', at: 1, memory: { desk: { ...EMPTY_DESK, windows, nextId: 2, focused: 1 }, recents: [], folder: null, home: null } }] }));
};
/** An app with tools of its own in the bar. */
const Tooled = () => <div className="h-full"><TitlebarTools className="fx-tools flex min-w-0 flex-1 items-center gap-[4px] px-[8px]" room={Number(asked().get('w')) < 560 ? 'narrow' : 'wide'}>{['Undo', 'Redo', 'Share'].map((name) => <button key={name} type="button" className="h-[34px] min-w-[44px] flex-none px-[6px] text-[13px]">{name}</button>)}</TitlebarTools><Board name="Kanban" /></div>;
const tooled = () => <Tooled />;
const plain = () => <Board name="Kanban" />;
const REACHING = [{ ...installOf(/** @type {{ appId: string }} */ (APPS[1].app).appId, 'Workspace'), id: HARNESS_INSTALL }];

const Several = ({ count }) => {
  // Each address says how it starts; what the one before it left is not it.
  useState(() => sessionStorage.removeItem(KEY));
  const people = useMemo(() => harnessPeople(count), [count]);
  return <Desks tree={SMALL} at="room" kept={kept} people={people} reaching={REACHING} pane={asked().has('tools') ? tooled : plain} />;
};
export const WINDOW_PEOPLE_SCENARIOS = Object.fromEntries([0, 1, 3, 12, 40].map((count) => [`window-people-${count}`, () => <Several count={count} />]));
