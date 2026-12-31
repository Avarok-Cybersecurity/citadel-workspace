/**
 * A person's desktop for one space: what "+" opens. It is theirs alone:
 * what is open, where, and the last folder are kept per account and space on this device
 * (lib/desktop/desk-store.ts), and nothing of it is written to the space.
 *
 * This wires the parts: the window manager's state (use-desk.ts), what can be opened
 * (use-desk-entries.ts), what was opened lately (use-desk-recents.ts) and each window's contents.
 * How any of it looks is a look's (looks/desk-look.ts), chosen by the person (use-desk-style.ts); what it does to the world goes through
 * the ports it is handed (desk-ports.ts).
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { NodeTabsModel } from '@/components/office/tabs/use-node-tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSelfName } from '@/hooks/use-self-name';
import { toast } from '@/hooks/use-toast';
import type { DeskPort } from '@/lib/desktop/desk-store';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { appIdsOf } from '@/lib/node-tabs/tab-list';
import { fileManagerTargetOf } from '@/lib/recent-files/recent-file-location';
import type { RecentFile } from '@/lib/recent-files/recent-file';
import { FILES_ENTRY, LAUNCHER_ENTRY, type DeskEntry, type RecentTile } from './desk-entries';
import { DeskMark } from './DeskMark';
import { DeskPortsProvider, type DeskPorts } from './desk-ports';
import type { FilesAsk } from './FilesWindow';
import { BackgroundPicker } from './looks/BackgroundPicker';
import type { DeskShellProps } from './looks/desk-look';
import type { DeskPlace } from '@/lib/desktop/desk-actions';
import { LookPicker } from './looks/LookPicker';
import { LookProvider, type LookInUse } from './looks/look-context';
import { DeskSurface } from './looks/shell/DeskSurface';
import { PhoneDesk } from './looks/shell/PhoneDesk';
import { Launcher, type LauncherProps } from './Launcher';
import { useClock } from './use-clock';
import { useDesk, type Desk } from './use-desk';
import type { DeskMap, FilesDesk } from './desk-ports';
import { paneFileOf, useFilesDesk } from './use-files-desk';
import { useDeskFiles, type DeskFiles } from './use-desk-files';
import { useDeskGround } from './use-desk-ground';
import type { GroundModel } from './ground-model';
import { useDeskPicture, type DeskPicture } from './use-desk-picture';
import { useDeskStyle, type DeskStyle } from './use-desk-style';
import { useMapLevels } from './use-map-levels';
import { pathTo } from '@/lib/desktop/desk-map';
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

export function Desktop({ nodeId, account, here, reaching, model, ports }: DesktopProps): JSX.Element {
  const signedIn: bigint | null = account === undefined || account <= 0n ? null : account;
  const port: DeskPort | null = useMemo((): DeskPort | null => (signedIn === null ? null : ports.store.forNode(signedIn, nodeId)), [ports.store, signedIn, nodeId]);
  const desk: Desk = useDesk(port, ports.clock);
  const { dispatch, memory } = desk;
  const open: readonly string[] = useMemo((): string[] => [...memory.desk.windows.map((w: DeskWindow): DeskEntry['app'] => w.app), ...memory.recents.map((r): DeskEntry['app'] => r.app)]
    .flatMap((app: DeskEntry['app']): string[] => (app.kind === 'app' ? [app.appId] : [])), [memory.desk.windows, memory.recents]);
  const entries: DeskEntries = useDeskEntries(reaching, open);
  const phone: boolean = useIsMobile();
  const self: ReturnType<typeof useSelfName> = useSelfName();

  const map: DeskMap = ports.useMap(account);
  const style: DeskStyle = useDeskStyle(useMemo(() => (signedIn === null ? null : ports.store.styleOf(signedIn)), [ports.store, signedIn]));
  const [choosing, setChoosing] = useState<boolean>(false);
  const path: DeskShellProps['path'] = useMemo((): DeskShellProps['path'] => pathTo(nodeId, map.node), [nodeId, map.node]);
  const levels: DeskShellProps['levels'] = useMapLevels({ wanted: style.look !== null && style.look.Beyond !== null, nodeId, node: map.node, store: ports.store, account: signedIn, here: memory.desk.windows });
  const [filesAsk, setFilesAsk] = useState<FilesAsk | null>(null);
  const openEntry: (entry: DeskEntry) => void = useCallback((entry: DeskEntry): void => dispatch({ kind: 'open', app: entry.app, reuse: true }), [dispatch]);
  const askFiles: (to: FilesAsk['to']) => void = useCallback((to: FilesAsk['to']): void => {
    dispatch({ kind: 'open', app: FILES_ENTRY.app, reuse: true });
    setFilesAsk((asked: FilesAsk | null): FilesAsk => ({ n: (asked?.n ?? 0) + 1, to }));
  }, [dispatch]);
  const openFile: (file: RecentFile) => void = useCallback((file: RecentFile): void => askFiles({ kind: 'target', target: fileManagerTargetOf(file) }), [askFiles]);
  const recents: readonly RecentTile[] = useRecentTiles({ apps: memory.recents, files: useRecentFiles(ports.recentFiles, signedIn), entryFor: entries.entryFor, openApp: openEntry, openFile });

  const tabs: readonly string[] = appIdsOf(model.list);
  const launcher: LauncherProps = {
    recents, apps: [FILES_ENTRY, ...entries.apps], appsKnown: here.kind === 'known', onOpen: openEntry,
    onStore: (): void => ports.openAppStore({ kind: 'browse' }),
    onStyle: (): void => setChoosing(true),
    addTabFor: (entry: DeskEntry): (() => void) | null => {
      const app: DeskEntry['app'] = entry.app;
      if (!model.canConfigure || app.kind !== 'app' || tabs.includes(app.appId)) return null;
      // A refusal is said by `change` itself (use-node-tabs.ts).
      return (): void => { void model.change({ kind: 'add', appId: app.appId }).then((added: boolean): void => { if (added) toast({ title: `${entry.name} is now a tab`, description: 'Everyone who can see this space has it.' }); }); };
    },
  };
  const tabFor: (entry: DeskEntry) => (() => void) | null = launcher.addTabFor;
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
  const content = (win: DeskWindow): ReactNode => {
    if (win.app.kind === 'launcher') return <Launcher {...launcher} />;
    if (win.app.kind === 'files') return ports.filesPane({ account: signedIn, spaceId: nodeId, folder: memory.folder, onFolder: desk.setFolder, ask: filesAsk, desk: filesDesk });
    if (win.app.kind === 'about') return ports.aboutPane();
    return ports.appPane(win.app.appId, String(win.id), paneFileOf(win.app, signedIn, dispatch, files.folder.at));
  };
  const entryOf = (win: DeskWindow): DeskEntry => entries.entryFor(win.app);
  const clock: string = useClock(ports.clock);
  const shown: readonly DeskEntry[] = useMemo((): DeskEntry[] => [FILES_ENTRY, LAUNCHER_ENTRY, ...entries.apps], [entries.apps]);
  const files: DeskFiles = useDeskFiles({ ports, account: signedIn, here, path, desk, installed: entries.installed, dispatch, askFiles });
  const filesDesk: FilesDesk = useFilesDesk({ desk: memory.desk, home: files.folder.at?.path ?? null, installed: entries.installed, creatable: files.creatable, dispatch });
  const picture: DeskPicture = useDeskPicture({ pictures: ports.pictures, account: signedIn, nodeId, wanted: backing || memory.desk.background?.id === 'picture' });
  const ground: GroundModel = useDeskGround({ desk: memory.desk, area: desk.area, phone, dispatch, entries: shown, folder: files.folder, creatable: files.creatable, picture: picture.url, onOpen: openEntry, onFile: files.open, onPlace, tabFor });
  const shell: DeskShellProps = {
    state: memory.desk, area: desk.area, onArea: desk.setArea, dispatch, entryOf, entryFor: entries.entryFor, entries: shown, ground, recents, onOpen: openEntry, onPlace,
    launcher, personName: self.name ?? self.username ?? 'You', mark: <DeskMark />, clock, content, levels, path, onDesk: map.goTo,
  };
  const { look } = style;
  const inUse: LookInUse | null = useMemo((): LookInUse | null => (look === null ? null : { spec: look.spec, plain: style.chosen.plain }), [look, style.chosen.plain]);
  return (
    <DeskPortsProvider value={ports}>
      <div className="h-full min-h-0 w-full" data-testid="desktop" data-look={look?.spec.id}>
        {/* Nothing is drawn until the look has arrived: a desk in no look would be a flash of bare boxes. */}
        {look !== null && inUse !== null && (
          <LookProvider value={inUse}>
            {phone ? <PhoneDesk state={shell.state} area={shell.area} onArea={shell.onArea} dispatch={dispatch} entryOf={entryOf} ground={ground} mark={shell.mark} content={content} /> : <DeskSurface shell={shell} look={look} />}
            <BackgroundPicker open={backing} onOpenChange={setBacking} chosen={memory.desk.background} onChoose={(to): void => dispatch({ kind: 'background', to })} picture={picture} />
          </LookProvider>
        )}
      </div>
      <LookPicker open={choosing} onOpenChange={setChoosing} chosen={style.chosen} themes={style.themes} onChoose={style.choose} onMore={(): void => ports.openAppStore({ kind: 'themes' })} />
    </DeskPortsProvider>
  );
}
