/**
 * Everything a desktop does to the world, as ports handed to it from outside: where it is kept,
 * the clock, the frames a held window is written on, the recent files, and how an app is opened.
 * The desktop's rules (lib/desktop) take none of these; its parts reach them only through here,
 * so a desktop can be stood up over other ports (a test's, another host's) unchanged.
 * (Full screen is the pane's, not the desktop's: its port is lib/fullscreen/screen-port.ts.)
 */
import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { AppStoreRequest } from '@/lib/citadel-apps/app-store-request';
import type { FolderItem, StorageHere } from '@/lib/desktop/desk-files';
import type { MapNode } from '@/lib/desktop/desk-map';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import type { DeskSpaceProps } from './DeskSpace';
import type { OrgPorts } from './org/org-ports';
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
  readonly useOrg: (here: InstallsHere) => OrgPorts;
  /** An app running in a window: `windowKey` is that window's own, so two windows of one app are two instances. */
  readonly appPane: (appId: string, windowKey: string) => ReactNode;
  /** The file browser in a window. */
  readonly filesPane: (props: FilesPaneProps) => ReactNode;
}

export interface FilesPaneProps {
  readonly account: bigint | null;
  /** The space whose desktop the window is on. */
  readonly spaceId: string;
  readonly folder: import('@/lib/desktop/desk-memory').KeptFolder | null;
  readonly onFolder: (folder: import('@/lib/desktop/desk-memory').KeptFolder | null) => void;
  readonly ask: import('./FilesWindow').FilesAsk | null;
}

const DeskPortsContext: React.Context<DeskPorts | null> = createContext<DeskPorts | null>(null);
export const DeskPortsProvider: React.Provider<DeskPorts | null> = DeskPortsContext.Provider;

export function useDeskPorts(): DeskPorts {
  const ports: DeskPorts | null = useContext(DeskPortsContext);
  if (ports === null) throw new Error('a part of the desktop was drawn outside a desktop: it has no ports');
  return ports;
}
