/** The Files window of one desktop: what it is let do there (cards, windows on a file) is that desktop's, with the apps of the place it stands in. */
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { CreatableFile } from '@/lib/desktop/create-file';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { useDeskPorts, type DeskPorts, type FilesDesk, type FilesPaneProps } from './desk-ports';
import { useDeskEntries, type DeskEntries } from './use-desk-entries';
import { homeOn, useCreatable } from './use-desk-files';
import type { Desk } from './use-desks';
import { useFilesDesk } from './use-files-desk';

interface DeskFilesPaneProps extends Pick<FilesPaneProps, 'account' | 'spaceId' | 'ask' | 'onAsked'> {
  desk: Desk; here: InstallsHere; reaching: readonly AppInstall[]; path: readonly MapStep[];
}
const NONE: readonly string[] = [];

export function DeskFilesPane({ desk, here, reaching, path, account, spaceId, ask, onAsked }: DeskFilesPaneProps): JSX.Element {
  const ports: DeskPorts = useDeskPorts();
  const { installed }: DeskEntries = useDeskEntries(reaching, NONE);
  const creatable: readonly CreatableFile[] = useCreatable(here, installed);
  const filesDesk: FilesDesk = useFilesDesk({ on: desk, home: homeOn(desk, path), installed, creatable });
  return <>{ports.filesPane({ account, spaceId, folder: desk.memory.folder, onFolder: desk.setFolder, ask, onAsked, desk: filesDesk })}</>;
}
