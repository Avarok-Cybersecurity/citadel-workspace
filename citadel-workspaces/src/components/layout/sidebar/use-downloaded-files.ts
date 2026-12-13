/**
 * What reached this agent, newest first: completed incoming transfers, and files this account pulled
 * back out of RE-VFS storage. One reader for the sidebar's list under Files and for search, so the
 * two cannot show different files.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisteredPeers } from '@/hooks';
import { fileTransferService, FILE_TRANSFER_EVENTS, type FileTransfer } from "@/lib/file-transfer";
import { useEventListeners } from "@/hooks";
import { transferDetails, revfsDownloadDetails, newestFirst, withKnownNames, type FileDetails, type KnownPeer } from './file-details';
import { revfsDownloadHistory, REVFS_DOWNLOAD_EVENTS, type RevfsDownloadRecord } from '@/lib/revfs/download-history';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { debugLog } from '@/lib/debug-config';

export function useDownloadedFiles(): FileDetails[] {
  const [files, setFiles] = useState<FileDetails[]>([]);
  const { registeredPeers } = useRegisteredPeers();

  /**
   * What reached this agent: completed incoming transfers, and files this
   * account pulled back out of RE-VFS storage. The second source was missing,
   * so a pull that landed on disk left this list saying "No downloaded files
   * yet".
   *
   * `latest` drops an answer overtaken by a newer load, so a slow history read
   * cannot write a stale list over a fresh one.
   */
  const latest: React.MutableRefObject<number> = useRef<number>(0);
  const loadFiles: () => Promise<void> = useCallback(async (): Promise<void> => {
    const ticket: number = ++latest.current;
    const usernameForCid = (cid: string): string | undefined =>
      registeredPeers.find(peer => peer.cid.toString() === cid)?.username;
    const transfers: FileTransfer[] = fileTransferService.getAllTransfers()
      .filter(t => t.state === 'complete' && t.isIncoming);

    let pulls: RevfsDownloadRecord[] = [];
    let owner: bigint | null = null;
    try {
      owner = await getCurrentCid();
      if (owner !== null) pulls = await revfsDownloadHistory.list(owner);
    } catch (error: unknown) {
      // The transfers are still worth showing when the history cannot be read.
      debugLog('FilesSection', 'RE-VFS download history unreadable:', error);
    }
    if (ticket !== latest.current) return;
    const peerFor = (cid: bigint): KnownPeer | undefined => registeredPeers.find(peer => peer.cid === cid.toString());
    setFiles(withKnownNames(newestFirst([
      ...transfers.map(t => transferDetails(t, usernameForCid)),
      ...pulls.map((record: RevfsDownloadRecord) => revfsDownloadDetails(record, owner)),
    ]), peerFor));
  }, [registeredPeers]);

  // Initial load
  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // Subscribe to file transfer completion and state change events
  useEventListeners(
    [FILE_TRANSFER_EVENTS.COMPLETED, FILE_TRANSFER_EVENTS.STATE_CHANGED, REVFS_DOWNLOAD_EVENTS.RECORDED],
    (): void => { void loadFiles(); }
  );

  // Also refresh on window focus in case events were missed while tab was inactive
  useEffect(() => {
    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        void loadFiles();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return (): void => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadFiles]);

  return files;
}
