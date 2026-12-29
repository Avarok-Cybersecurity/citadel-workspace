/**
 * A person's desktop for one space: what "+" opens. It is theirs alone:
 * what is open, where, and the last folder are kept per account and space on this device
 * (lib/desktop/desk-store.ts), and nothing of it is written to the space.
 *
 * This wires the parts: the window manager's state (use-desk.ts), what can be opened
 * (use-desk-entries.ts), what was opened lately (use-desk-recents.ts) and each window's contents.
 * How any of it looks is a look's (looks/desk-look.ts); what it does to the world goes through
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
import { DESK_LOOK } from './looks';
import type { DeskPlace, DeskShellProps } from './looks/desk-look';
import { Launcher, type LauncherProps } from './Launcher';
import { useClock } from './use-clock';
import { useDesk, type Desk } from './use-desk';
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
    addTabFor: (entry: DeskEntry): (() => void) | null => {
      const app: DeskEntry['app'] = entry.app;
      if (!model.canConfigure || app.kind !== 'app' || tabs.includes(app.appId)) return null;
      // A refusal is said by `change` itself (use-node-tabs.ts).
      return (): void => { void model.change({ kind: 'add', appId: app.appId }).then((added: boolean): void => { if (added) toast({ title: `${entry.name} is now a tab`, description: 'Everyone who can see this space has it.' }); }); };
    },
  };
  const onPlace = (place: DeskPlace): void => {
    if (place === 'files') askFiles({ kind: 'target', target: { storage: { kind: 'server' }, path: '/', item: null, via: null } });
    else if (place === 'network') askFiles({ kind: 'network' });
    else if (place === 'store') ports.openAppStore({ kind: 'browse' });
    else if (place === 'all-apps') openEntry(LAUNCHER_ENTRY);
    else model.desktop.close();
  };
  const content = (win: DeskWindow): ReactNode => {
    if (win.app.kind === 'launcher') return <Launcher {...launcher} />;
    if (win.app.kind === 'files') return ports.filesPane({ account: signedIn, folder: memory.folder, onFolder: desk.setFolder, ask: filesAsk });
    return ports.appPane(win.app.appId, String(win.id));
  };
  const entryOf = (win: DeskWindow): DeskEntry => entries.entryFor(win.app);
  const clock: string = useClock(ports.clock);
  const shell: DeskShellProps = {
    state: memory.desk, area: desk.area, onArea: desk.setArea, dispatch, entryOf, entries: [FILES_ENTRY, LAUNCHER_ENTRY, ...entries.apps], recents, onOpen: openEntry, onPlace,
    launcher, personName: self.name ?? self.username ?? 'You', mark: <DeskMark />, clock, content,
  };
  const Shell: typeof DESK_LOOK.Wide = phone ? DESK_LOOK.Narrow : DESK_LOOK.Wide;
  return (
    <DeskPortsProvider value={ports}>
      <div className="h-full min-h-0 w-full" data-testid="desktop" data-look={DESK_LOOK.id}><Shell {...shell} /></div>
    </DeskPortsProvider>
  );
}
