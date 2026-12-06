/**
 * The documents folders over RE-VFS: a direct chat's in the storage the two peers share, where
 * both see it; the scratchpad's in the account's own server tree. The app's engine loads lazily,
 * so it is reached through the loader, never imported here.
 */
import { revfsWhenStarted } from '@/lib/revfs/revfs-loader';
import { liveDocumentsIn, type LiveDocument, type LiveDocumentEntry } from '@/lib/revfs/live-documents';
import type { RevfsNode } from '@/types/revfs-types';
import { debugLog } from '@/lib/debug-config';
import type { DocumentsFolders, FolderDocument, FolderPlace } from './documents-folder';

/** What of the engine the folders use. */
export interface FolderEngine {
  getTree(myCid: bigint, peerCid: bigint): Promise<RevfsNode>;
  getServerTree(myCid: bigint): Promise<RevfsNode>;
  placeLiveDocument(myCid: bigint, peerCid: bigint, doc: LiveDocument, at: number): Promise<boolean>;
  serverPlaceLiveDocument(myCid: bigint, doc: LiveDocument, at: number): Promise<void>;
}

export function documentsFoldersOver(engine: () => Promise<FolderEngine>): DocumentsFolders {
  return {
    keep: async (account: bigint, place: FolderPlace, doc: LiveDocument, at: number): Promise<void> => {
      const service: FolderEngine = await engine();
      if (place.kind === 'scratchpad') { await service.serverPlaceLiveDocument(account, doc, at); return; }
      const acknowledged: boolean = await service.placeLiveDocument(account, place.cid, doc, at);
      // Kept here either way; the engine queues what the peer has not acknowledged and sends it again.
      if (!acknowledged) debugLog('DocumentsFolder', `the entry for ${doc.id} is not yet in ${place.cid.toString()}'s copy; queued`);
    },
    list: async (account: bigint, place: FolderPlace): Promise<readonly FolderDocument[]> => {
      const service: FolderEngine = await engine();
      const tree: RevfsNode = place.kind === 'peer' ? await service.getTree(account, place.cid) : await service.getServerTree(account);
      return liveDocumentsIn(tree).map((e: LiveDocumentEntry): FolderDocument => ({ id: e.id, title: e.title, openedAt: e.openedAt }));
    },
  };
}

/** The app's engine, once started; waits `startWithinMs` for it, then says it has not started. */
export function revfsDocumentsFolders(startWithinMs: number): DocumentsFolders {
  return documentsFoldersOver(async (): Promise<FolderEngine> => {
    const module: Awaited<ReturnType<typeof revfsWhenStarted>> = await revfsWhenStarted(startWithinMs);
    if (module === null) throw new Error('the file system has not started, so the Documents folder cannot be reached');
    return module.revfsService;
  });
}
