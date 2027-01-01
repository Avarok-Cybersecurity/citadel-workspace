/**
 * Two people's real desktops over the server's relay as it is (lib/desktop/people/__tests__/relay.ts):
 * who is in a window stands in its bar and nowhere else, belongs to the frame whatever the app in it
 * does, and is said to nobody from a private desktop. The apps, storage and roster are the test's.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { NodeTabsModel } from '@/components/office/tabs/use-node-tabs';
import { listedApps } from '@/lib/citadel-apps/listing-model';
import { keptDeskRecord } from '@/lib/desktop/desk-codec';
import type { MapNode } from '@/lib/desktop/desk-map';
import { deskStore } from '@/lib/desktop/desk-store';
import type { PeopleStore, PeopleWire, WindowPerson } from '@/lib/desktop/people/window-people';
import { Relay, Clock } from '@/lib/desktop/people/__tests__/relay';
import type { ShareMode } from '@/lib/desktop/strip';
import { EMPTY_DESK, type DeskWindow } from '@/lib/desktop/window-types';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { installOf, listingOf } from '@/test/app-manifests';
import { Desktop } from '../../Desktop';
import type { DeskPorts } from '../../desk-ports';
import { PAGE_DESK_PORTS } from '../../desk-ports-page';
import { usePeopleIn, useWindowPeopleStore } from '../window-people-context';

const KANBAN: string = 'com.acme.kanban';
const NODES: Record<string, MapNode> = { room: { id: 'room', name: 'Room', parent: null, children: [], kind: 'Room' } };
const MAP: ReturnType<DeskPorts['useMap']> = { node: (id: string): MapNode | null => NODES[id] ?? null, goTo: (): void => undefined };
const LISTED: ReturnType<typeof listedApps>[number] = listedApps([listingOf({ id: KANBAN, name: 'Kanban', surfaces: ['desktop_window'] })])[0];
const INSTALLS: AppInstall[] = [{ ...installOf(KANBAN, 'Workspace') }];
const HERE: InstallsHere = { kind: 'known', installs: INSTALLS, me: 'maya', nodeId: 'room', ancestors: [], chosen: new Map() };
const WIN: DeskWindow = { id: 1, app: { kind: 'app', appId: KANBAN }, rect: { x: 60, y: 40, w: 900, h: 380 }, mode: 'normal', minimised: false };
const NAMES: Record<string, string> = { 1: 'Maya Lindqvist', 2: 'Ada Lovelace', 3: 'Rota' };

let clock: Clock; let relay: Relay;
const pass = (ms: number): void => act((): void => clock.forward(ms));

/** What any app is to its frame: it can be started again, and may ask who is here. */
function App(): JSX.Element {
  const [run, setRun] = useState<number>(0);
  return <div><button type="button" onClick={(): void => setRun(run + 1)}>Start again</button><Inside key={run} /></div>;
}
function Inside(): JSX.Element { const store: PeopleStore | null = useWindowPeopleStore(); if (store === null) throw new Error('no frame'); return <Names of={store} />; }
function Names({ of }: { of: Parameters<typeof usePeopleIn>[0] }): JSX.Element { return <output>{usePeopleIn(of).map((p: WindowPerson): string => p.name).join(', ')}</output>; }

interface Shown { readonly root: HTMLElement; readonly messaged: string[] }
function desktop(cid: bigint, { share = 'read' as ShareMode, place = 'room' as string | null }: { share?: ShareMode; place?: string | null } = {}): Shown {
  const id: string = place ?? 'private:1';
  let kept: unknown = keptDeskRecord({ style: { id: 'classic', plain: false }, themes: [],
    strip: { desks: [{ id, name: 'Here', place, base: 'room', temporary: false, share }], current: id, page: 'room', next: 2, unseen: [] },
    nodes: [{ node: id, at: 1, memory: { desk: { ...EMPTY_DESK, windows: [WIN], nextId: 2, focused: 1 }, recents: [], folder: null, home: null } }] });
  const none = (): Promise<void> => Promise.resolve();
  const messaged: string[] = [];
  const wire: PeopleWire = relay.page(cid).wire;
  const folder: ReturnType<DeskPorts['useFolder']> = { at: null, storage: { kind: 'ready' }, exists: false, items: [], make: none, rename: none, duplicate: none, remove: none, read: (): Promise<Uint8Array> => Promise.resolve(new Uint8Array()) };
  const ports: DeskPorts = {
    ...PAGE_DESK_PORTS,
    clock: { ...PAGE_DESK_PORTS.clock, now: clock.now, after: clock.after },
    store: deskStore({ records: { keyOf: (): string => 'k', keys: (): Promise<string[]> => Promise.resolve(['k']), get: (): Promise<unknown> => Promise.resolve(kept), put: (_k: string, v: unknown): Promise<void> => { kept = v; return none(); } }, locks: { run: <T,>(_n: string, work: () => Promise<T>): Promise<T> => work() }, now: (): number => 3, report: (e: unknown): void => { throw e; } }),
    recentFiles: { ...PAGE_DESK_PORTS.recentFiles, list: (): Promise<[]> => Promise.resolve([]), subscribe: () => (): void => undefined },
    useMap: () => MAP, useFolder: () => folder,
    useOrg: () => ({ About: (): null => null, mayRun: (): boolean => true, version: '', openAbout: (): void => undefined }),
    Space: ({ children }) => <>{children}</>, appPane: (): JSX.Element => <App />,
    people: {
      world: { clock, random: (): number => 0.5, newSource: (): string => `s${cid}`, whoIs: (who: bigint) => ({ username: `u${who}`, name: NAMES[who.toString()], kind: who === 3n ? 'bot' : 'person' }) },
      onRenamed: () => (): void => undefined, useWire: () => wire, usePresent: () => true,
      useMessage: () => (who: bigint, username: string): void => { messaged.push(`${who} ${username}`); },
    },
  };
  const env: Partial<AppZoneEnvironment> = { nodeId: 'room', data: { listing: () => Promise.resolve({ ok: true, value: LISTED }) } as Partial<AppZoneEnvironment['data']> as AppZoneEnvironment['data'] };
  const model: Partial<NodeTabsModel> = { list: { tabs: [], source: 'none' } as Partial<NodeTabsModel['list']> as NodeTabsModel['list'], canConfigure: false };
  const { container } = render(<AppZoneContext.Provider value={env as AppZoneEnvironment}><ConfirmDialogProvider><Desktop nodeId="room" account={cid} here={HERE} reaching={INSTALLS} model={model as NodeTabsModel} ports={ports} /></ConfirmDialogProvider></AppZoneContext.Provider>);
  return { root: container, messaged };
}
const faces = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>('.desk-titlebar [data-testid="desk-people"]');
const ready = async (root: HTMLElement): Promise<void> => { await waitFor((): void => { expect(root.querySelector('output')).not.toBeNull(); }, { timeout: 5_000 }); };

beforeEach((): void => {
  clock = new Clock(); relay = new Relay(clock); relay.allow('room', 1n, 2n, 3n);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
});
afterEach((): void => { vi.restoreAllMocks(); });

describe('the bar of a window', () => {
  it('names whoever else has it open, just before its controls, and is bare when nobody has', async () => {
    const maya: Shown = desktop(1n);
    await ready(maya.root);
    pass(2_000);
    expect(faces(maya.root)).toBeNull();
    const ada: Shown = desktop(2n);
    await ready(ada.root);
    pass(3_000);
    expect(faces(maya.root)?.getAttribute('aria-label')).toBe('1 person in this window: Ada Lovelace');
    expect(faces(ada.root)?.getAttribute('aria-label')).toBe('1 person in this window: Maya Lindqvist');
    expect(maya.root.querySelector('[data-desk-slot="presence"]')?.nextElementSibling?.getAttribute('aria-label')).toBe('Minimise Kanban');
    fireEvent.click(within(ada.root).getByRole('button', { name: 'Close Kanban' }));
    pass(1_500);
    expect(faces(maya.root)).toBeNull();
  });

  it('keeps them, and hands them to what is inside, while the app is started again', async () => {
    const maya: Shown = desktop(1n); const ada: Shown = desktop(2n);
    await ready(maya.root); await ready(ada.root);
    pass(3_000);
    const before: HTMLElement | null = faces(maya.root);
    expect(maya.root.querySelector('output')?.textContent).toBe('Ada Lovelace');
    fireEvent.click(within(maya.root).getByText('Start again'));
    expect(maya.root.querySelector('output')?.textContent).toBe('Ada Lovelace');
    expect(faces(maya.root)).toBe(before);
  });

  it('lists them with what they are and since when, and writes to the one asked for', async () => {
    const maya: Shown = desktop(1n); const ada: Shown = desktop(2n); const rota: Shown = desktop(3n);
    for (const d of [maya, ada, rota]) await ready(d.root);
    pass(5_000);
    fireEvent.click(faces(maya.root) as HTMLElement);
    const list: HTMLElement = await screen.findByTestId('desk-people-list');
    const rows: string[] = within(list).getAllByRole('listitem').map((el: HTMLElement): string => el.textContent ?? '');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Only you type here');
    expect(rows.join('\n')).toMatch(/Ada LovelaceHere since/);
    expect(rows.join('\n')).toMatch(/Rota · a botHere since/);
    // The keyboard is in it and stays in it; Esc gives it back.
    expect(document.activeElement).toBe(list);
    fireEvent.keyDown(list, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(within(list).getByRole('button', { name: 'Message Rota' }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Tab' });
    expect(document.activeElement).toBe(within(list).getByRole('button', { name: 'Message Ada Lovelace' }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByTestId('desk-people-list')).toBeNull();
    expect(document.activeElement).toBe(faces(maya.root));
    fireEvent.click(faces(maya.root) as HTMLElement);
    fireEvent.pointerDown(within(maya.root).getByText('Start again'));
    expect(screen.queryByTestId('desk-people-list')).toBeNull();
    fireEvent.click(faces(maya.root) as HTMLElement);
    fireEvent.click(within(screen.getByTestId('desk-people-list')).getByRole('button', { name: 'Message Ada Lovelace' }));
    expect(maya.messaged).toEqual(['2 u2']);
    await waitFor((): void => { expect(screen.queryByTestId('desk-people-list')).toBeNull(); });
  });

  it('is said aloud once it is quiet, not at each coming and going', async () => {
    const maya: Shown = desktop(1n);
    await ready(maya.root);
    const said = (): string => within(maya.root).getByTestId('desk-people-said').textContent ?? '';
    const ada: Shown = desktop(2n);
    await ready(ada.root);
    pass(2_500);
    expect(said()).toBe('');
    pass(2_000);
    expect(said()).toBe('1 person in this window: Ada Lovelace');
    const rota: Shown = desktop(3n);
    await ready(rota.root);
    pass(10_000);
    expect(said()).toBe('1 person in this window: Ada Lovelace');
    pass(30_000);
    expect(said()).toMatch(/^1 person and 1 bot in this window/);
  });
});

describe('a desktop that is not shared', () => {
  it.each([['private', { place: null, share: 'off' as const }], ['set to Off', { share: 'off' as const }]])('%s says nothing and shows nothing', async (_what, how) => {
    const maya: Shown = desktop(1n, how); const ada: Shown = desktop(2n);
    await ready(maya.root); await ready(ada.root);
    pass(120_000);
    expect(relay.sent.length).toBeGreaterThan(0);
    expect(relay.sent.filter((s): boolean => s.from === 1n)).toEqual([]);
    expect([faces(maya.root), faces(ada.root)]).toEqual([null, null]);
  });
});
