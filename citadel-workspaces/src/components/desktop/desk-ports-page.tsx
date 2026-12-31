/** The desktop's ports on a workspace page: IndexedDB, the wall clock, the display's frames, the App Store and the app runtime. */
import type { ReactNode } from 'react';
import { AppTabPane } from '@/components/office/app-zone/AppTabPane';
import { openAppStore } from '@/lib/citadel-apps/app-store-request';
import { deviceDeskStore } from '@/lib/desktop/desk-device';
import { deviceDeskPictures } from '@/lib/desktop/desk-picture';
import { pageRecentFiles } from '@/lib/recent-files/page-recent-files';
import type { DeskPorts, FilesPaneProps } from './desk-ports';
import { DeskSpace } from './DeskSpace';
import { useOrgPorts } from './org/use-org-ports';
import { FilesWindow } from './FilesWindow';
import { useDeskFolder } from './use-desk-folder';
import { useDeskMap } from './use-desk-map';

export const PAGE_DESK_PORTS: DeskPorts = {
  store: deviceDeskStore,
  recentFiles: pageRecentFiles,
  clock: {
    now: (): number => Date.now(),
    after: (ms: number, run: () => void): (() => void) => { const timer: ReturnType<typeof setTimeout> = setTimeout(run, ms); return (): void => clearTimeout(timer); },
    every: (ms: number, run: () => void): (() => void) => { const timer: ReturnType<typeof setInterval> = setInterval(run, ms); return (): void => clearInterval(timer); },
  },
  frames: { request: (run: () => void): number => requestAnimationFrame(run), cancel: (frame: number): void => cancelAnimationFrame(frame) },
  openAppStore,
  useMap: useDeskMap,
  useFolder: useDeskFolder,
  pictures: deviceDeskPictures,
  Space: DeskSpace,
  useOrg: useOrgPorts,
  appPane: (appId: string, windowKey: string): ReactNode => <AppTabPane appId={appId} tabId={`desktop:${windowKey}`} placed="window" />,
  filesPane: (props: FilesPaneProps): ReactNode => <FilesWindow {...props} />,
};
