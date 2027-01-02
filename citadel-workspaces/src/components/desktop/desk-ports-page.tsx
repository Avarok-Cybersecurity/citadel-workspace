/** The desktop's ports on a workspace page: IndexedDB, the wall clock, the display's frames, the App Store and the app runtime. */
import type { ReactNode } from 'react';
import { AboutWindow } from '@/components/about/AboutWindow';
import { openAppStore } from '@/lib/citadel-apps/app-store-request';
import { deviceDeskStore } from '@/lib/desktop/desk-device';
import { suspendedOf } from '@/lib/desktop/suspended/page-suspended';
import { downloadBlob } from '@/lib/document-files';
import { deviceDeskPictures } from '@/lib/desktop/desk-picture';
import { pageRecentFiles } from '@/lib/recent-files/page-recent-files';
import type { DeskPorts, FilesPaneProps, PaneFile } from './desk-ports';
import { DeskSpace } from './DeskSpace';
import { FileAppPane } from './FileAppPane';
import { useOrgPorts } from './org/use-org-ports';
import { deskClock } from './page-clock';
import { PAGE_PEOPLE } from './people/page-people';
import { FilesWindow } from './FilesWindow';
import { PAGE_NEW_FILES } from './page-files';
import { WindowAppPane } from './WindowAppPane';
import { useDeskFolder } from './use-desk-folder';
import { useDeskCall } from './use-desk-call';
import { useDeskSeeing } from './use-desk-seeing';
import { useDeskMap } from './use-desk-map';

export const PAGE_DESK_PORTS: DeskPorts = {
  store: deviceDeskStore,
  recentFiles: pageRecentFiles,
  clock: deskClock,
  frames: { request: (run: () => void): number => requestAnimationFrame(run), cancel: (frame: number): void => cancelAnimationFrame(frame) },
  openAppStore,
  useMap: useDeskMap,
  useFolder: useDeskFolder,
  pictures: deviceDeskPictures,
  Space: DeskSpace,
  useOrg: useOrgPorts,
  people: PAGE_PEOPLE,
  appPane: (appId: string, windowKey: string, on: PaneFile | null): ReactNode => (on?.card === true
    ? <FileAppPane appId={appId} tabId={`desktop:${windowKey}`} on={on} />
    : <WindowAppPane appId={appId} tabId={`desktop:${windowKey}`} on={on} />),
  suspendedOf,
  newFiles: PAGE_NEW_FILES,
  download: (name: string, bytes: Uint8Array): void => downloadBlob(new Blob([bytes.slice().buffer]), name),
  aboutPane: (): ReactNode => <AboutWindow />,
  filesPane: (props: FilesPaneProps): ReactNode => <FilesWindow {...props} />,
  useCall: useDeskCall,
  // The page is told nothing of a VPN: the agent's is not reported to it. Until it is, the bar says nothing of one.
  useVpn: (): null => null,
  useSeeing: useDeskSeeing,
};
