/**
 * Several desktops with files on them, as the real Desktop wires them: each has a folder of its
 * own, its cards and windows are drawn under names no other desktop's are, what the Files window is
 * let do is done on the desktop that window is on, and closing one that has a card can be undone.
 * The person's storage, the apps and the file browser are ports the test holds; the rest is real.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { NodeTabsModel } from '@/components/office/tabs/use-node-tabs';
import type { DeskMemory } from '@/lib/desktop/desk-memory';
import { keptDeskRecord } from '@/lib/desktop/desk-codec';
import { deskStore } from '@/lib/desktop/desk-store';
import type { MapNode } from '@/lib/desktop/desk-map';
import { EMPTY_DESK, type DeskState, type DeskWindow, type WindowApp } from '@/lib/desktop/window-types';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { installOf, listingOf } from '@/test/app-manifests';
import { Desktop } from '../Desktop';
import type { DeskFolder, DeskPorts, FilesPaneProps, PaneFile } from '../desk-ports';
import { PAGE_DESK_PORTS } from '../desk-ports-page';
import { listedApps } from '@/lib/citadel-apps/listing-model';

const PAD: string = 'com.acme.pad';
const NODES: Record<string, MapNode> = {
  hw: { id: 'hw', name: 'Halden Works', parent: null, children: ['room'], kind: 'Workspace' },
  room: { id: 'room', name: 'Room', parent: 'hw', children: [], kind: 'Room' },
};
const LISTED: ReturnType<typeof listedApps>[number] = listedApps([listingOf({ id: PAD, name: 'Pad', surfaces: ['desktop_window'], opens: { extensions: ['note'], surface: 'desktop_window', max_bytes: 1024n }, creates: [{ name: 'Note', extension: 'note', file_name: 'Untitled', surface: 'desktop_window', widget: true }] })])[0];
const INSTALLS: AppInstall[] = [{ ...installOf(PAD, 'Workspace'), granted: ['files.opened'] }];
const HERE: InstallsHere = { kind: 'known', installs: INSTALLS, me: 'maya', nodeId: 'room', ancestors: ['hw'], chosen: new Map() };
const win = (id: number, app: WindowApp): DeskWindow => ({ id, app, rect: { x: 60, y: 40, w: 520, h: 380 }, mode: 'normal', minimised: false });
const memory = (desk: Partial<DeskState>, home: string | null): DeskMemory => ({ desk: { ...EMPTY_DESK, ...desk }, recents: [], folder: null, home });

interface Seen { readonly folders: Set<string | null>; readonly panes: Map<string, PaneFile | null>; readonly files: { last: FilesPaneProps | null } }
async function shown(): Promise<Seen> {
  const seen: Seen = { folders: new Set(), panes: new Map(), files: { last: null } };
  let kept: unknown = keptDeskRecord({ style: { id: 'classic', plain: false }, themes: [],
    strip: { desks: [{ id: 'room', name: 'Room', place: 'room', base: 'room', temporary: false, share: 'off' }, { id: 'private:1', name: 'Desktop 1', place: null, base: 'room', temporary: false, share: 'off' }], current: 'room', page: 'room', next: 2, unseen: [] },
    nodes: [
      { node: 'room', at: 2, memory: memory({ windows: [win(1, { kind: 'files' })], cards: [{ id: 2, key: 'file:Ideas.note', appId: PAD, size: { c: 3, r: 2 } }], nextId: 3, focused: 1 }, '/Desktop/Room') },
      { node: 'private:1', at: 1, memory: memory({ cards: [{ id: 2, key: 'file:Ideas.note', appId: PAD, size: { c: 3, r: 2 } }], nextId: 3 }, null) },
    ] });
  const none = (): Promise<void> => Promise.resolve();
  const folders: Map<string | null, DeskFolder> = new Map();
  const folderAt = (path: string | null): DeskFolder => {
    const known: DeskFolder | undefined = folders.get(path);
    if (known !== undefined) return known;
    const made: DeskFolder = { at: path === null ? null : { account: 7n, path }, storage: { kind: 'ready' }, exists: path === '/Desktop/Room', items: [], make: none, rename: none, duplicate: none, remove: none, read: (): Promise<Uint8Array> => Promise.resolve(new Uint8Array()) };
    folders.set(path, made);
    return made;
  };
  const ports: DeskPorts = {
    ...PAGE_DESK_PORTS,
    store: deskStore({ records: { keyOf: (): string => 'k', keys: (): Promise<string[]> => Promise.resolve(['k']), get: (): Promise<unknown> => Promise.resolve(kept), put: (_k: string, v: unknown): Promise<void> => { kept = v; return none(); } }, locks: { run: <T,>(_n: string, work: () => Promise<T>): Promise<T> => work() }, now: (): number => 3, report: (e: unknown): void => { throw e; } }),
    recentFiles: { ...PAGE_DESK_PORTS.recentFiles, list: (): Promise<[]> => Promise.resolve([]), subscribe: () => (): void => undefined },
    useMap: () => MAP, useFolder: (_a: bigint | null, path: string | null): DeskFolder => { seen.folders.add(path); return folderAt(path); },
    useOrg: () => ({ About: (): null => null, mayRun: (): boolean => true, version: '', openAbout: (): void => undefined }),
    Space: ({ children }) => <>{children}</>,
    appPane: (id: string, key: string, on: PaneFile | null): JSX.Element => { seen.panes.set(key, on); return <p data-testid="pane" data-key={key}>{id}</p>; },
    filesPane: (props: FilesPaneProps): JSX.Element => { seen.files.last = props; return <p>Files here</p>; },
  };
  const env: Partial<AppZoneEnvironment> = { nodeId: 'room', data: { listing: () => Promise.resolve({ ok: true, value: LISTED }) } as Partial<AppZoneEnvironment['data']> as AppZoneEnvironment['data'] };
  const model: Partial<NodeTabsModel> = { list: { tabs: [], source: 'none' } as Partial<NodeTabsModel['list']> as NodeTabsModel['list'], canConfigure: false };
  render(<AppZoneContext.Provider value={env as AppZoneEnvironment}><ConfirmDialogProvider><Desktop nodeId="room" account={7n} here={HERE} reaching={INSTALLS} model={model as NodeTabsModel} ports={ports} /></ConfirmDialogProvider></AppZoneContext.Provider>);
  await screen.findByText('Files here', undefined, { timeout: 5000 });
  return seen;
}
const MAP: ReturnType<DeskPorts['useMap']> = { node: (id: string): MapNode | null => NODES[id] ?? null, goTo: (): void => undefined };
const go = async (desk: string): Promise<void> => { fireEvent.click(document.querySelector(`[data-desk-mark="${desk}"]`) as Element); await waitFor((): void => { expect(document.querySelector(`.desk-slide[data-kind="ground"][data-desk="${desk}"]`)?.getAttribute('data-near')).toBe('true'); }); };
const cardsOn = (desk: string): string[] => [...document.querySelectorAll<HTMLElement>(`.desk-slide[data-kind="ground"][data-desk="${desk}"] [data-testid="desk-card"]`)].map((el: HTMLElement): string => el.dataset.key ?? '');
const keys = (): string[] => screen.getAllByTestId('pane').map((el: HTMLElement): string => el.dataset.key ?? '');

beforeEach((): void => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
  // Asked for no motion: jsdom animates nothing, and what is asserted is where things end up.
  const still: typeof window.matchMedia = window.matchMedia;
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string): MediaQueryList => Object.assign(still(query), { matches: query.includes('reduce') }));
});
afterEach((): void => { vi.restoreAllMocks(); });

describe('what is on a desktop', () => {
  it('is in a folder of its own, a private one too, and a card of one name on two of them is two apps on two files', async () => {
    const seen: Seen = await shown();
    await go('private:1');
    expect([...seen.folders].filter((p: string | null): boolean => p !== null)).toEqual(['/Desktop/Room', '/Desktop/Desktop 1']);
    expect(new Set(keys()).size).toBe(2);
    expect(['room', 'private:1'].map((desk: string): string | undefined => seen.panes.get(`${desk}#card-2`)?.path)).toEqual(['/Desktop/Room/Ideas.note', '/Desktop/Desktop 1/Ideas.note']);
  });

  it('is put there by the Files window that is on it, whichever desktop the person is on by then', async () => {
    const seen: Seen = await shown();
    await go('private:1');
    await waitFor((): void => { expect(seen.files.last?.desk.cardFor('/Desktop/Room/Plan.note')).not.toBeNull(); });
    // That one is a card there already, by the name it has in that desktop's folder.
    expect(seen.files.last?.desk.cardFor('/Desktop/Room/Ideas.note')).toBeNull();
    act((): void => seen.files.last?.desk.cardFor('/Desktop/Room/Plan.note')?.(null));
    act((): void => seen.files.last?.desk.open('/Desktop/Room/Plan.note', PAD));
    expect([cardsOn('room'), cardsOn('private:1')]).toEqual([['file:Ideas.note', 'file:Plan.note'], ['file:Ideas.note']]);
    expect([...seen.panes].filter(([, on]): boolean => on?.card === false).map(([key, on]): string => `${key} ${on?.path ?? ''}`)).toEqual(['room#4 /Desktop/Room/Plan.note']);
  });

  it('slides in the first time it is gone to, and a window taken along to it stays where it is', async () => {
    await shown();
    const enters = (kind: string, desk: string): string | undefined => document.querySelector<HTMLElement>(`.desk-slide[data-kind="${kind}"][data-desk="${desk}"]`)?.dataset.enter;
    expect(enters('ground', 'room')).toBeUndefined();
    fireEvent.keyDown(document.body, { key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true, altKey: true, shiftKey: true });
    await waitFor((): void => { expect(enters('ground', 'private:1')).toBe('right'); });
    expect(document.querySelector('.desk-slide[data-kind="window"][data-desk="private:1"]')).not.toBeNull();
    expect(enters('window', 'private:1')).toBeUndefined();
    // Drawn already, it moves from where it is.
    await go('room');
    await go('private:1');
    expect(enters('ground', 'private:1')).toBeUndefined();
  });

  it('comes back with its cards when a closed one is brought back', async () => {
    await shown();
    await go('private:1');
    fireEvent.click(await screen.findByTestId('desk-org-button'));
    const org: HTMLElement = await screen.findByTestId('org');
    fireEvent.click(within(org).getByTestId('org-x'));
    await waitFor((): void => { expect(cardsOn('room')).toEqual([]); });
    expect(screen.getByTestId('desk-notice').textContent).toContain('Room is closed. Its window and widget are saved.');
    expect(org.querySelector('[data-place="room"]')?.getAttribute('data-state')).toBe('saved');
    fireEvent.click(screen.getByTestId('desk-undo'));
    await waitFor((): void => { expect(cardsOn('room')).toEqual(['file:Ideas.note']); });
    expect(keys()).toContain('room#card-2');
  });
});
