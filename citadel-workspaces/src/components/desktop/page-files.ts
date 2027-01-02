/** The person's own server storage as the desktop's windows use it: the file an app is on, and a new one. */
import { revfsService } from '@/lib/revfs';
import { namesIn, newServerFile } from '@/lib/revfs/new-server-file';
import { ServerFiles, type ServerFile } from '@/lib/revfs/server-file-source';
import type { NewFilesPort } from './desk-ports';

export const PAGE_SERVER_FILES: ServerFiles = new ServerFiles(revfsService);
export const PAGE_NEW_FILES: NewFilesPort = {
  names: (account: bigint, folder: string): Promise<ReadonlySet<string>> => namesIn(revfsService, account, folder),
  make: async (account: bigint, folder: string, name: string, bytes: Uint8Array): Promise<ServerFile> => PAGE_SERVER_FILES.at(account, await newServerFile(revfsService, account, folder, name, bytes)),
};
