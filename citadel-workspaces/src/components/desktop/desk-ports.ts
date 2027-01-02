/**
 * Everything a desktop does to the world, as ports handed to it from outside: where it is kept,
 * the clock, the frames a held window is written on, the recent files, and how an app is opened.
 * The desktop's rules (lib/desktop) take none of these; its parts reach them only through here,
 * so a desktop can be stood up over other ports (a test's, another host's) unchanged.
 * (Full screen is the pane's, not the desktop's: its port is lib/fullscreen/screen-port.ts.)
 */
import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { AppStoreRequest } from '@/lib/citadel-apps/app-store-request';
import type { FileOpener } from '@/lib/citadel-apps/openers/openers';
import type { SavedFile } from '@/lib/desktop/app-window/app-window';
import type { CallReading, VpnState } from '@/lib/desktop/bars/bar-status';
import type { Seeing } from '@/lib/desktop/seen-by-others';
import type { SuspendedApps } from '@/lib/desktop/suspended/suspended-apps';
import type { FolderItem, StorageHere } from '@/lib/desktop/desk-files';
import type { MapNode } from '@/lib/desktop/desk-map';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import type { DeskSpaceProps } from './DeskSpace';
import type { OrgPorts } from './org/org-ports';
import type { PeoplePort } from './people/people-port';
import type { DeskPictures } from '@/lib/desktop/desk-picture';
import type { DeskStore } from '@/lib/desktop/desk-store';
import type { RecentFilesStore } from '@/lib/recent-files/recent-files-store';

export interface ClockPort {
  /** Wall-clock milliseconds. */
  readonly now: () => number;
  /** Runs `run` once, `ms` from now; returns the cancel. */
  readonly after: (ms: number, run: () => void) => () => void;
  /** Runs `run` every `ms`; returns the stop. */
  readonly every: (ms: number, run: () => void) => () => void;
}

/** The display's frames: a held window is written once per frame. */
export interface FramePort {
  readonly request: (run: () => void) => number;
  readonly cancel: (frame: number) => void;
}

/** The tree as the host has it, and the way to another space's desktop: what a look with a map is built from. */
export interface DeskMap {
  readonly node: (id: string) => MapNode | null;
  readonly goTo: (nodeId: string) => void;
}

/**
 * The folder a desktop's own files are in, in the person's private storage: what is in it, live,
 * and the changes the desktop makes there. Every change rejects with a reason when it was not made.
 */
export interface DeskFolder {
  /** Whose storage it is in, and where; null while either is not known. */
  readonly at: { readonly account: bigint; readonly path: string } | null;
  readonly storage: StorageHere;
  /** Whether the folder is there; it is made with the first thing put in it. */
  readonly exists: boolean;
  readonly items: readonly FolderItem[];
  readonly make: (what: { readonly kind: 'file' | 'folder'; readonly name: string }) => Promise<void>;
  readonly rename: (item: FolderItem, to: string) => Promise<void>;
  /** A copy beside it, under a name of its own. */
  readonly duplicate: (item: FolderItem) => Promise<void>;
  readonly remove: (item: FolderItem) => Promise<void>;
  readonly read: (item: FolderItem) => Promise<Uint8Array>;
}

/** The file of the person's own storage an app is open on here. */
export interface PaneFile {
  readonly account: bigint;
  readonly path: string;
  /** In a card on the desktop: only what the app shows. */
  readonly card: boolean;
  /** It is somewhere else, or called something else. */
  readonly onMoved: (from: string, to: string) => void;
}

/** What the file browser asks of the desktop its window is on. */
export interface FilesDesk {
  /** The apps that open a file of the person's own storage in a window here, saving it where it is. */
  readonly openers: readonly FileOpener[];
  /** The app that makes files like this one here (create-file.ts). */
  readonly makerOf: (name: string) => string | null;
  readonly open: (path: string, appId: string) => void;
  /** Stands the file at `path` on the desktop as a card, growing from `from`; null for a file that cannot be one, or is. */
  readonly cardFor: (path: string) => ((from: DOMRect | null) => void) | null;
}

/** New files in the person's own storage. Each rejects, in words for a person. */
export interface NewFilesPort {
  /** What is in `folder` already; nothing where it is not there yet. */
  readonly names: (account: bigint, folder: string) => Promise<ReadonlySet<string>>;
  /** Makes `name` there, and the folders on the way; never over a file that is there. */
  readonly make: (account: bigint, folder: string, name: string, bytes: Uint8Array) => Promise<SavedFile>;
}

/** The call this person is in, as the start bar shows it, and the way back to where it is held. */
export interface CallPort { readonly reading: CallReading; readonly back: () => void }
/** What this device's VPN is doing, and the way to its settings where there is one. */
export interface VpnPort { readonly state: VpnState; readonly open: (() => void) | null }

export interface DeskPorts {
  readonly store: DeskStore;
  readonly recentFiles: RecentFilesStore;
  readonly clock: ClockPort;
  readonly frames: FramePort;
  readonly openAppStore: (request: AppStoreRequest) => void;
  /** A hook, called once per desktop on every render: the host's tree changes, and the desktop follows it. */
  readonly useMap: (account: bigint | undefined) => DeskMap;
  /** A hook, like `useMap`: the folder at `path`, null while where it is is not known. */
  readonly useFolder: (account: bigint | null, path: string | null) => DeskFolder;
  readonly pictures: DeskPictures;
  /** Around whatever runs with a place's apps (DeskSpace.tsx). */
  readonly Space: ComponentType<DeskSpaceProps>;
  /** A hook, like `useMap`: what the organisation says of a place. */
  readonly useOrg: (here: InstallsHere, openAbout: () => void) => OrgPorts;
  /** Who else is in the windows of a shared desktop. */
  readonly people: PeoplePort;
  /** An app running in a window or a card: `windowKey` is that one's own, so two windows of one app are two instances. `on` is the file it is open on. */
  readonly appPane: (appId: string, windowKey: string, on: PaneFile | null) => ReactNode;
  /** What the account's apps left suspended on this device. */
  readonly suspendedOf: (account: bigint) => SuspendedApps;
  readonly newFiles: NewFilesPort;
  /** Hands the person a file to keep. */
  readonly download: (name: string, bytes: Uint8Array) => void;
  /** The version, and this computer's own figures. */
  readonly aboutPane: () => ReactNode;
  /** The file browser in a window. */
  readonly filesPane: (props: FilesPaneProps) => ReactNode;
  /** A hook, like `useMap`: null while this person is in no call. */
  readonly useCall: () => CallPort | null;
  /** A hook, like `useMap`: null where the host is told nothing of a VPN, and the bar then says nothing of one. */
  readonly useVpn: () => VpnPort | null;
  /** The ways this desktop is shown to somebody else now (lib/desktop/seen-by-others.ts); none while only its person sees it. */
  readonly useSeeing: () => readonly Seeing[];
}

export interface FilesPaneProps {
  readonly account: bigint | null;
  /** The space whose desktop the window is on. */
  readonly spaceId: string;
  readonly folder: import('@/lib/desktop/desk-memory').KeptFolder | null;
  readonly onFolder: (folder: import('@/lib/desktop/desk-memory').KeptFolder | null) => void;
  readonly ask: import('./FilesWindow').FilesAsk | null;
  /** It went there: the asking is over, whichever desktop the window is taken to next. */
  readonly onAsked: () => void;
  readonly desk: FilesDesk;
}

const DeskPortsContext: React.Context<DeskPorts | null> = createContext<DeskPorts | null>(null);
export const DeskPortsProvider: React.Provider<DeskPorts | null> = DeskPortsContext.Provider;

export function useDeskPorts(): DeskPorts {
  const ports: DeskPorts | null = useContext(DeskPortsContext);
  if (ports === null) throw new Error('a part of the desktop was drawn outside a desktop: it has no ports');
  return ports;
}
