/**
 * A person's desktops, side by side, as one space's Desktop tab shows them: what "+" opens. They are theirs:
 * what is open, where, and the last folder are kept per account and space on this device
 * (lib/desktop/desk-store.ts), and nothing of it is written to the space.
 *
 * This wires the parts: the window manager's state (use-desks.ts), what can be opened
 * (use-desk-entries.ts), what was opened lately (use-desk-recents.ts) and each window's contents.
 * Others may see which apps are open on a desktop that is shared, and nothing else of it (people/).
 * How any of it looks is a look's (looks/desk-look.ts), chosen by the person (use-desk-style.ts); what it does to the world goes through
 * the ports it is handed (desk-ports.ts).
 */
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type LazyExoticComponent, type MutableRefObject, type ReactNode } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { NodeTabsModel } from '@/components/office/tabs/use-node-tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSelfName } from '@/hooks/use-self-name';
import { toast } from '@/hooks/use-toast';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DesksPort } from '@/lib/desktop/desk-store';
import { drawnWindows, frameKey, frontAt, memoryOn, windowAt, type DesksAction, type WindowAt } from '@/lib/desktop/desks';
import { deskOf, isFull, sharedPlace, slotOf, type StripDesk } from '@/lib/desktop/strip';
import { savedWords } from '@/lib/desktop/desk-things';
import { covers } from '@/lib/citadel-apps/install-covers';
import { DeskGroundHost } from './DeskGroundHost';
import type { OrgPorts } from './org/org-ports';
import type { OrgViewProps } from './org/OrgView';
import type { StripPlace, StripShell } from './strip-shell';
import type { Sharing } from './ground-model';
import { useSharing } from './people/use-sharing';
import { useWindowPeople } from './people/use-window-people';
import type { WindowPeople } from '@/lib/desktop/people/window-people';
import { useDesks, type Desk, type DesksLive } from './use-desks';
import { useNotice, type NoticeBoard } from './use-notice';
import type { DeskMemory } from '@/lib/desktop/desk-memory';
import { openAbout, type DeskState, type Rect, type WindowApp } from '@/lib/desktop/window-types';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { appIdsOf } from '@/lib/node-tabs/tab-list';
import { fileManagerTargetOf } from '@/lib/recent-files/recent-file-location';
import type { RecentFile } from '@/lib/recent-files/recent-file';
import { FILES_ENTRY, LAUNCHER_ENTRY, TASK_MANAGER_ENTRY, type DeskEntry, type RecentTile } from './desk-entries';
import { DeskMark } from './DeskMark';
import { DeskPortsProvider, type DeskPorts } from './desk-ports';
import type { FilesAsk } from './FilesWindow';
import type { DeskShellProps } from './looks/desk-look';
import type { DeskPlace } from '@/lib/desktop/desk-actions';
import { PaneScreen } from '@/components/shared/pane-screen';
import type { PaneFullscreen } from '@/hooks/use-pane-fullscreen';
import { LOOK_IDS, lookName, type LookId } from '@/lib/desktop/looks/look-spec';
import type { ThemePackage } from '@/lib/desktop/looks/theme-format';
import type { BarShell, GroundHand } from './looks/shell/bar/bar-shell';
import { LookPicker } from './looks/LookPicker';
import { LookProvider, type LookInUse } from './looks/look-context';
import { DeskSurface } from './looks/shell/DeskSurface';
import { PhoneDesk } from './looks/shell/PhoneDesk';
import { Launcher, type LauncherProps } from './Launcher';
import { WindowGuard } from './WindowGuard';
import { useClock } from './use-clock';
import type { DeskMap } from './desk-ports';
import { DeskFilesPane } from './DeskFilesPane';
import { homeOn } from './use-desk-files';
import { paneFileOf } from './use-files-desk';
import { useDeskStyle, type DeskStyle } from './use-desk-style';
import { pathTo } from '@/lib/desktop/desk-map';
import type { SaveHome } from './looks/shell/SaveSheet';
import { taskDeskOf } from './task-manager/task-desk';
import { useAppWindows, type AppWindowsLive } from './use-app-windows';
import { useDeskEntries, type DeskEntries } from './use-desk-entries';
import { useRecentFiles, useRecentTiles } from './use-desk-recents';

interface DesktopProps {
  nodeId: string;
  /** The reader's CID; undefined until the tab knows it, and then nothing is kept. */
  account: bigint | undefined;
  here: InstallsHere;
  /** The installs that reach this person in this space. */
  reaching: readonly AppInstall[];
  /** The space's tabs: an app can be made one for everyone by who may, and the Desktop tab closed. */
  model: NodeTabsModel;
  /** What the desktop does to the world (desk-ports.ts). */
  ports: DeskPorts;
}

/** After this long a desktop that was left empty is out of sight, and goes. */
const SWEEP_MS: number = 460;
/** Fetched when it is first looked at: many never do. */
const OrgView: LazyExoticComponent<(props: OrgViewProps) => JSX.Element> = lazy(() => import('./org/OrgView').then((m) => ({ default: m.OrgView })));
const NOWHERE: readonly AppInstall[] = [];

export function Desktop({ nodeId, account, here, reaching, model, ports }: DesktopProps): JSX.Element {
  const signedIn: bigint | null = account === undefined || account <= 0n ? null : account;
  const map: DeskMap = ports.useMap(account);
  const port: DesksPort | null = useMemo((): DesksPort | null => (signedIn === null ? null : ports.store.desksOf(signedIn)), [ports.store, signedIn]);
  const live: DesksLive = useDesks(port, { id: nodeId, name: map.node(nodeId)?.name ?? 'This space' }, ports.clock);
  const { desks, act, area } = live;
  const on: StripDesk | null = deskOf(desks.strip, desks.strip.current);
  const base: string = on === null || (on.base !== nodeId && map.node(on.base) === null) ? nodeId : on.base;
  const current: string = on?.id ?? nodeId;
  const desk: Desk = live.desk(current);
  const { dispatch, memory } = desk;
  const { clock } = ports;
  useEffect((): (() => void) => clock.after(SWEEP_MS, (): void => act({ kind: 'sweep' })), [current, act, clock]);

  // What is installed in the other places the desktops stand in, as each says it.
  const [elsewhere, setElsewhere] = useState<ReadonlyMap<string, InstallsHere>>(new Map());
  const onHere: (id: string, now: InstallsHere) => void = useCallback((id: string, now: InstallsHere): void => setElsewhere((all) => new Map(all).set(id, now)), []);
  const hereOf = (id: string): InstallsHere => (id === nodeId ? here : elsewhere.get(id) ?? { kind: 'unknown' });
  const reachingIn = (id: string): readonly AppInstall[] => { if (id === nodeId) return reaching; const h: InstallsHere = hereOf(id); return h.kind === 'known' ? h.installs.filter((i: AppInstall): boolean => covers(i.scope, h.me, h.nodeId, h.ancestors)) : NOWHERE; };

  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  if (on !== null && !visited.has(current)) setVisited(new Set([...visited, current]));
  const open: readonly string[] = useMemo((): string[] => [...desks.on.values()].flatMap((m): WindowApp[] => [...m.desk.windows.map((w: DeskWindow): WindowApp => w.app), ...m.recents.map((r): WindowApp => r.app)])
    .flatMap((app: WindowApp): string[] => (app.kind === 'app' ? [app.appId] : [])), [desks.on]);
  const hereNow: readonly AppInstall[] = reachingIn(base);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a filtered list is new every render; what it is made of is not
  const entries: DeskEntries = useDeskEntries(useMemo((): readonly AppInstall[] => hereNow, [base, reaching, elsewhere]), open);
  const phone: boolean = useIsMobile();
  const self: ReturnType<typeof useSelfName> = useSelfName();
  const notice: NoticeBoard = useNotice(clock);
  const { say } = notice;

  const baseOf = (id: string): string => { const b: string | undefined = deskOf(desks.strip, id)?.base; return b === undefined || map.node(b) === null ? nodeId : b; };
  const windows: AppWindowsLive = useAppWindows({ ports, account: signedIn, live, current, notice, entryFor: entries.entryFor, installsOn: (id: string): readonly AppInstall[] | null => (hereOf(baseOf(id)).kind === 'known' ? reachingIn(baseOf(id)) : null) });
  const people: WindowPeople = useWindowPeople({ port: ports.people, account: signedIn, desks, node: map.node, reachingIn });
  const sharingOf: (id: string) => Sharing | null = useSharing({ of: port?.key ?? null, live, notice, placeName: (id: string): string => map.node(id)?.name ?? 'this space' });

  const style: DeskStyle = useDeskStyle(useMemo(() => (signedIn === null ? null : ports.store.styleOf(signedIn)), [ports.store, signedIn]));
  const [choosing, setChoosing] = useState<boolean>(false);
  const path: DeskShellProps['path'] = useMemo((): DeskShellProps['path'] => pathTo(base, map.node), [base, map.node]);
  const [filesAsk, setFilesAsk] = useState<(FilesAsk & { readonly desk: string }) | null>(null);
  const filesAsked: () => void = useCallback((): void => setFilesAsk(null), []);
  const openEntry: (entry: DeskEntry) => void = (entry: DeskEntry): void => dispatch({ kind: 'open', app: entry.app, reuse: true });
  const askFilesOn = (on: string) => (to: FilesAsk['to']): void => {
    live.desk(on).dispatch({ kind: 'open', app: FILES_ENTRY.app, reuse: true });
    setFilesAsk((asked) => ({ n: (asked?.n ?? 0) + 1, to, desk: on }));
  };
  const askFiles: (to: FilesAsk['to']) => void = askFilesOn(current);
  const openFile = (file: RecentFile): void => askFiles({ kind: 'target', target: fileManagerTargetOf(file) });
  const recents: readonly RecentTile[] = useRecentTiles({ apps: memory.recents, files: useRecentFiles(ports.recentFiles, signedIn), entryFor: entries.entryFor, openApp: openEntry, openFile });

  const tabs: readonly string[] = appIdsOf(model.list);
  // The tabs are this page's: an app of another place is made a tab there.
  const tabFor = (entry: DeskEntry): (() => void) | null => {
    const { app } = entry;
    if (base !== nodeId || !model.canConfigure || app.kind !== 'app' || tabs.includes(app.appId)) return null;
    // A refusal is said by `change` itself (use-node-tabs.ts).
    return (): void => { void model.change({ kind: 'add', appId: app.appId }).then((added: boolean): void => { if (added) toast({ title: `${entry.name} is now a tab`, description: 'Everyone who can see this space has it.' }); }); };
  };
  const launcher: LauncherProps = {
    recents, apps: [FILES_ENTRY, ...entries.apps, TASK_MANAGER_ENTRY], appsKnown: hereOf(base).kind === 'known', onOpen: openEntry,
    onStore: (): void => ports.openAppStore({ kind: 'browse' }), onStyle: (): void => setChoosing(true), addTabFor: tabFor,
  };
  const [backing, setBacking] = useState<boolean>(false);
  const onPlace = (place: DeskPlace): void => {
    if (place === 'files') askFiles({ kind: 'target', target: { storage: { kind: 'server' }, path: '/', item: null, via: null } });
    else if (place === 'network') askFiles({ kind: 'network' });
    else if (place === 'store') ports.openAppStore({ kind: 'browse' });
    else if (place === 'all-apps') openEntry(LAUNCHER_ENTRY);
    else if (place === 'style') setChoosing(true);
    else if (place === 'background') setBacking(true);
    else model.desktop.close();
  };
  /** What a desktop's folder is named for: its place, or a private one itself, whose files are not its base's. */
  const filesPathOf = (id: string): DeskShellProps['path'] => { const d: StripDesk | null = deskOf(desks.strip, id); return d?.place === null ? [{ nodeId: d.id, name: d.name }] : pathTo(baseOf(id), map.node); };
  const inside = (win: DeskWindow, at: string): ReactNode => {
    const its: Desk = live.desk(at);
    if (win.app.kind === 'launcher') return <Launcher {...launcher} />;
    if (win.app.kind === 'about') return ports.aboutPane();
    if (win.app.kind === 'task-manager') return ports.taskPane(taskDeskOf({ account: signedIn, desks, drawn: visited, current, nameOf, windows, entryFor: entries.entryFor, dispatchOn: (id: string, action): void => live.desk(id).dispatch(action), goTo: (to: string): void => act({ kind: 'go', to }) }));
    const base: string = baseOf(at);
    if (win.app.kind === 'files') return <DeskFilesPane desk={its} account={signedIn} spaceId={base} here={hereOf(base)} reaching={reachingIn(base)} path={filesPathOf(at)} ask={filesAsk?.desk === at ? filesAsk : null} onAsked={filesAsked} />;
    return <ports.Space nodeId={base} onHere={null}>{ports.appPane(win.app.appId, frameKey(desks, { desk: at, id: win.id }), paneFileOf(win.app, signedIn, its.dispatch, homeOn(its, filesPathOf(at))))}</ports.Space>;
  };
  const content = (win: DeskWindow, at: string): ReactNode => <WindowGuard>{inside(win, at)}</WindowGuard>;

  const nameOf = (d: StripDesk): string => (d.place === null ? d.name : map.node(d.place)?.name ?? d.name);
  const { strip: kept } = desks;
  const enter = (id: string): void => {
    if (slotOf(kept, id) < 0 && isFull(kept)) { say('You have as many desktops as fit. Close one first.', null); return; }
    act({ kind: 'enter', place: { id, name: map.node(id)?.name ?? id } });
  };
  const carry: StripShell['carry'] = (window: WindowAt, to: string, where): void => {
    const win: DeskWindow | null = windowAt(desks, window);
    if (win === null || window.desk === to) return;
    if (slotOf(kept, to) < 0) { if (isFull(kept)) { enter(to); return; } enter(to); }
    const landed: number = memoryOn(desks, to).desk.nextId;
    const from: StripDesk | null = deskOf(kept, window.desk);
    act({ kind: 'carry', window, to, ...where });
    const target: StripDesk | null = deskOf(kept, to);
    say(`${windows.entryOf(win, window.desk).name} is now on ${target === null ? map.node(to)?.name ?? 'that desktop' : nameOf(target)}.`, from === null ? null : (): void => {
      act({ kind: 'reopen', desk: from, slot: slotOf(kept, from.id) });
      act({ kind: 'carry', window: { desk: to, id: landed }, to: from.id, rect: win.rect, mode: win.mode });
      act({ kind: 'go', to: from.id });
    });
  };
  const grounds: MutableRefObject<Map<string, GroundHand>> = useRef<Map<string, GroundHand>>(new Map());
  const onHand: (id: string, hand: GroundHand | null) => void = useCallback((id: string, hand: GroundHand | null): void => { if (hand === null) grounds.current.delete(id); else grounds.current.set(id, hand); }, []);
  const closeDesk = (id: string): void => {
    const gone: StripDesk | null = deskOf(kept, id);
    if (gone === null) return;
    if (kept.desks.length < 2) { say('This is your only desktop, so it stays open.', null); return; }
    const { desk: left }: DeskMemory = memoryOn(desks, id);
    const slot: number = slotOf(kept, id);
    act({ kind: 'close', desk: id });
    say(`${nameOf(gone)} is closed. ${savedWords(left)}`.trim(), (): void => { act({ kind: 'reopen', desk: gone, slot }); act({ kind: 'go', to: kept.current ?? id }); });
  };
  const { look } = style;
  const strip: StripShell = {
    desks: kept.desks.map((d: StripDesk): StripPlace => ({ id: d.id, name: nameOf(d), temporary: d.temporary, place: d.place, shared: sharedPlace(d) !== null })),
    current, full: isFull(kept), drawn: visited, windows: drawnWindows(desks, visited), act: (action: DesksAction): void => { if (action.kind === 'new' && isFull(kept)) say('You have as many desktops as fit. Close one first.', null); else act(action); },
    near: (): void => setVisited((v) => { const at: number = slotOf(kept, current); return new Set([...v, ...[kept.desks[at - 1], kept.desks[at + 1]].flatMap((d?: StripDesk): string[] => (d === undefined ? [] : [d.id]))]); }),
    dispatchOn: (id: string) => live.desk(id).dispatch, front: frontAt(desks), carry,
    ground: (id: string): ReactNode => (
      <ports.Space nodeId={baseOf(id)} onHere={baseOf(id) === nodeId ? null : onHere}>
        <DeskGroundHost desk={live.desk(id)} account={signedIn} here={hereOf(baseOf(id))} reaching={reachingIn(baseOf(id))} path={filesPathOf(id)} phone={phone} icons={phone || look?.spec.backdrop.icons === true}
          backing={backing && id === current} onBacking={setBacking} askFiles={askFilesOn(id)} onPlace={onPlace} tabFor={tabFor} sharing={sharingOf(id)} onHand={onHand} />
      </ports.Space>
    ),
  };
  const screen: PaneFullscreen | null = useContext(PaneScreen);
  const bar: BarShell = {
    screen, sharing: sharingOf(current), ground: (): GroundHand | null => grounds.current.get(current) ?? null, look: style.chosen.id,
    looks: [...LOOK_IDS.map((id: LookId) => ({ id, name: lookName(id) })), ...style.themes.map(({ id, name }: ThemePackage) => ({ id, name }))], onLook: (id: string): void => style.choose({ ...style.chosen, id }),
    onAppPage: (appId: string): void => ports.openAppStore({ kind: 'link', link: { appId, nodeId: null, version: null, server: null } }),
  };
  const org: OrgPorts = ports.useOrg(here, useCallback((): void => act({ kind: 'on', desk: current, action: openAbout, at: clock.now() }), [act, current, clock]));
  const deskIn = (id: string): { readonly desk: DeskState; readonly open: boolean } | null => { const m: DeskMemory | undefined = desks.on.get(id); const isOpen: boolean = slotOf(kept, id) >= 0; return m === undefined && !isOpen ? null : { desk: memoryOn(desks, id).desk, open: isOpen }; };
  const middle = (win: DeskWindow | null): { x: number; y: number; w: number; h: number } => { const r: Rect = win?.rect ?? { x: 0, y: 0, w: 640, h: 440 }; return area === null ? r : { ...r, x: Math.max(0, (area.w - r.w) / 2), y: Math.max(0, (area.h - r.h) / 2) }; };
  const shell: DeskShellProps = {
    bar,
    state: memory.desk, area, onArea: live.setArea, dispatch, entryOf: (win: DeskWindow, at: string = current): DeskEntry => windows.entryOf(win, at), windowIn: windows.of, suspended: windows.suspended,
    saveHome: (id: string): SaveHome | null => { const home: string | null = homeOn(live.desk(id), filesPathOf(id)); return signedIn === null || home === null ? null : { account: signedIn, home }; }, entryFor: entries.entryFor, entries: [FILES_ENTRY, LAUNCHER_ENTRY, ...entries.apps, TASK_MANAGER_ENTRY], recents, onOpen: openEntry, onPlace,
    launcher, personName: self.name ?? self.username ?? 'You', mark: <DeskMark />, clock: useClock(clock), content, path, onDesk: enter, strip, notice, peopleIn: (win: DeskWindow, at: string) => people.of(frameKey(desks, { desk: at, id: win.id })),
    organisation: (props): ReactNode => <Suspense fallback={null}><OrgView {...props} here={base} onPlaceDesk={on?.place === base} node={map.node} ports={org} deskIn={deskIn} entryFor={entries.entryFor} appOf={(w: WindowAt): WindowApp | null => windowAt(desks, w)?.app ?? null}
      onEnter={enter} onPut={(w: WindowAt, id: string): void => { if (w.desk === id) { act({ kind: 'go', to: id }); return; } carry(w, id, { rect: middle(windowAt(desks, w)), mode: 'normal' }); act({ kind: 'go', to: id }); }} onCloseDesk={closeDesk} say={(text: string): void => say(text, null)} /></Suspense>,
  };
  const inUse: LookInUse | null = useMemo((): LookInUse | null => (look === null ? null : { spec: look.spec, plain: style.chosen.plain }), [look, style.chosen.plain]);
  return (
    <DeskPortsProvider value={ports}>
      <div className="h-full min-h-0 w-full" data-testid="desktop" data-look={look?.spec.id}>
        {/* Nothing is drawn until the look has arrived: a desk in no look would be a flash of bare boxes. */}
        {look !== null && inUse !== null && (
          <LookProvider value={inUse}>{phone ? <PhoneDesk shell={shell} /> : <DeskSurface shell={shell} look={look} />}</LookProvider>
        )}
      </div>
      <LookPicker open={choosing} onOpenChange={setChoosing} chosen={style.chosen} themes={style.themes} onChoose={style.choose} onMore={(): void => ports.openAppStore({ kind: 'themes' })} />
    </DeskPortsProvider>
  );
}
