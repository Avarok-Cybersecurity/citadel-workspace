/** What is said to others, and what never is: the rules people/seats.ts makes, down to the bytes that are sent. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppInstall, InstallScope } from 'citadel-workspace-client-ts';
import type { StripDesk } from '../../strip';
import type { DeskWindow, WindowApp } from '../../window-types';
import { MAX_SEATS, readMessage, writeMessage, type PeopleMessage } from '../message';
import { isPeopleMessage } from '../mark';
import { reachesThePlace, sharedWindows, type SharedWindow } from '../seats';
import type { WindowPeople } from '../window-people';
import { Clock, Relay } from './relay';

const DESK: StripDesk = { id: 'room', name: 'Merger talks', place: 'room', base: 'room', temporary: false, share: 'read' };
const PRIVATE: StripDesk = { id: 'private:1', name: 'Desktop 1', place: null, base: 'room', temporary: false, share: 'off' };
const KANBAN: WindowApp = { kind: 'app', appId: 'com.acme.kanban' };
const install = (scope: InstallScope): AppInstall => ({ id: 'install-7', app_id: 'com.acme.kanban', scope }) as AppInstall;
const win = (app: WindowApp, minimised: boolean = false): { key: string; win: DeskWindow } => ({ key: 'room#1', win: { id: 1, app, rect: { x: 0, y: 0, w: 1, h: 1 }, mode: 'normal', minimised } });
const said = (desk: StripDesk, app: WindowApp, scope: InstallScope = 'Workspace', current: boolean = true): readonly SharedWindow[] => sharedWindows({ desk, windows: [win(app)], current, installOf: () => install(scope), ancestors: ['ops', 'hq'] });

describe('which windows are said', () => {
  it('an app on a shared desktop, by its install alone', () => {
    expect(said(DESK, KANBAN)).toEqual([{ key: 'room#1', place: 'room', install: 'install-7', here: true }]);
    expect(said({ ...DESK, share: 'collaborate' }, KANBAN)).toHaveLength(1);
  });
  it('nothing on a desktop set to Off, and nothing on a private one', () => {
    expect(said({ ...DESK, share: 'off' }, KANBAN)).toEqual([]);
    expect(said(PRIVATE, KANBAN)).toEqual([]);
    // Even one kept with a mode it should not have.
    expect(said({ ...PRIVATE, share: 'read' }, KANBAN)).toEqual([]);
  });
  it('never a file, the file browser, the launcher or About', () => {
    expect(said(DESK, { ...KANBAN, file: '/Desktop/Payroll.note' })).toEqual([]);
    for (const kind of ['files', 'launcher', 'about'] as const) expect(said(DESK, { kind })).toEqual([]);
  });
  it('only an app everyone in the place already knows is there', () => {
    const reaches = (scope: InstallScope): boolean => reachesThePlace(scope, 'room', ['ops', 'hq']);
    expect(['Workspace', { Node: 'room' }, { NodeTree: 'room' }, { NodeTree: 'hq' }].map((s): boolean => reaches(s as InstallScope))).toEqual([true, true, true, true]);
    expect([{ Node: 'ops' }, { NodeTree: 'elsewhere' }, { SelfOnly: 'maya' }, { Users: ['maya', 'bob'] }, { GroupChat: { group_id: 'g', members: ['maya'] } }, { PeerChat: { members: ['maya', 'bob'] } }]
      .map((s): boolean => reaches(s as InstallScope))).toEqual([false, false, false, false, false, false]);
    expect(said(DESK, KANBAN, { SelfOnly: 'maya' } as InstallScope)).toEqual([]);
  });
  it('a window put away, or on a desktop they are not on, is kept but they are not in it', () => {
    expect(sharedWindows({ desk: DESK, windows: [win(KANBAN, true)], current: true, installOf: () => install('Workspace'), ancestors: [] })[0].here).toBe(false);
    expect(said(DESK, KANBAN, 'Workspace', false)[0].here).toBe(false);
  });
});

describe('what is sent', () => {
  let clock: Clock; let relay: Relay;
  beforeEach((): void => { clock = new Clock(); relay = new Relay(clock); relay.allow('room', 1n, 2n); });
  const show = (people: WindowPeople, shared: readonly SharedWindow[], present: boolean = true): void => { people.update({ windows: ['room#1'], shared, present }); clock.forward(130_000); };

  it('nothing at all from a private desktop, one that is Off, or a window that is not said', () => {
    const { people } = relay.page(1n);
    show(people, said(PRIVATE, KANBAN)); show(people, said({ ...DESK, share: 'off' }, KANBAN)); show(people, said(DESK, { ...KANBAN, file: '/x' }));
    people.stop();
    expect(relay.sent).toEqual([]);
  });
  it('nothing for somebody who hides that they are online, or whose page is out of sight', () => {
    const { people } = relay.page(1n);
    show(people, said(DESK, KANBAN), false);
    expect(relay.sent).toEqual([]);
  });
  it('a goodbye and then nothing once it is set to Off', () => {
    const { people } = relay.page(1n);
    show(people, said(DESK, KANBAN));
    relay.sent.length = 0;
    show(people, []);
    expect(relay.sent.map((s) => readMessage(s.payload)?.seats)).toEqual([[]]);
  });
  it('one coming and one going a second at most, however often windows come and go', () => {
    const { people } = relay.page(1n);
    for (let i: number = 0; i < 40; i += 1) { people.update({ windows: ['room#1'], shared: i % 2 === 0 ? said(DESK, KANBAN) : [], present: true }); clock.forward(100); }
    expect(relay.sent.length).toBeGreaterThan(1);
    expect(relay.sent.length).toBeLessThanOrEqual(8);
  });
  it('one thing and no more to a place that said no', () => {
    const asked: string[] = [];
    const { wire, people } = relay.page(9n);
    people.join({ ...wire, send: (place: string, payload: Uint8Array, refused: () => void): void => { asked.push(place); wire.send(place, payload, refused); } });
    show(people, said(DESK, KANBAN));
    expect(asked).toEqual(['room']);
  });
  it('no name of a person, a place, a file or an app is in any of it', () => {
    const { people } = relay.page(1n);
    show(people, said(DESK, KANBAN));
    const text: string = relay.sent.map((s): string => new TextDecoder().decode(s.payload)).join('\n');
    expect(relay.sent.length).toBeGreaterThan(0);
    expect(text).toContain('install-7');
    for (const word of ['Merger', 'room', 'kanban', 'acme', 'Desktop']) expect(text).not.toContain(word);
  });
});

describe('what is believed', () => {
  const say = (seats: { install: string; forMs: number }[], source: string = 'p'): Uint8Array => writeMessage({ source, asks: false, beatMs: 8_000, seats });
  it('who somebody is comes from the server’s stamp: the message has no room to claim another', () => {
    const read: PeopleMessage | null = readMessage(say([{ install: 'i', forMs: 4_000 }]));
    expect(Object.keys(read ?? {}).sort()).toEqual(['asks', 'beatMs', 'seats', 'source']);
  });
  it('what does not read, reads as another version, or is a document’s own is nobody’s', () => {
    const good: Uint8Array = say([{ install: 'i', forMs: 0 }]);
    expect(readMessage(good)).not.toBeNull();
    expect(readMessage(good.slice(0, -2))).toBeNull();
    expect(readMessage(new Uint8Array([...good.slice(0, 3), 2, ...good.slice(4)]))).toBeNull();
    expect(isPeopleMessage(new Uint8Array([...good.slice(0, 3), 2, ...good.slice(4)]))).toBe(true);
    const documents: Uint8Array = new Uint8Array([0x43, 0x44, 0x41, 1, 9, 9]);
    expect(isPeopleMessage(documents)).toBe(false);
    expect(readMessage(documents)).toBeNull();
    expect(readMessage(new Uint8Array(4_000))).toBeNull();
  });
  it('is bounded: windows, pages and people', () => {
    const many: { install: string; forMs: number }[] = Array.from({ length: MAX_SEATS + 9 }, (_, i: number) => ({ install: `${i}`.padStart(64, 'x'), forMs: 9e12 }));
    const full: Uint8Array = say(many);
    expect(full.byteLength).toBeLessThan(3_072);
    expect(readMessage(full)?.seats).toHaveLength(MAX_SEATS);
    const clock: Clock = new Clock(); const relay: Relay = new Relay(clock);
    const cids: bigint[] = Array.from({ length: 400 }, (_, i: number): bigint => BigInt(i + 2));
    relay.allow('room', 1n, ...cids);
    const { people } = relay.page(1n);
    people.update({ windows: ['w'], shared: [{ key: 'w', place: 'room', install: 'i', here: true }], present: true });
    for (let s: number = 0; s < 9; s += 1) relay.relay(2n, 'room', say([{ install: 'i', forMs: 0 }], `s${s}`));
    cids.slice(1).forEach((cid: bigint): void => { relay.relay(cid, 'room', say([{ install: 'i', forMs: 0 }])); });
    expect(people.of('w').get()).toHaveLength(200);
  });
});
