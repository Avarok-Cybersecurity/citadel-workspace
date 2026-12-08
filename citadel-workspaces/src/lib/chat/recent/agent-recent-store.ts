/**
 * The app's recent-documents store: the agent's LocalDB, the browser's Web Locks, the wall clock.
 * Kept apart from recent-store.ts so the store's rules import no session singleton.
 */
import { agentLocalDb } from '@/lib/host-ports/agent-local-db';
import { webLocks } from '@/lib/storage/web-locks';
import { chatRecentStore, type RecentStore } from './recent-store';
import { folderBackedRecentStore } from './documents-folder';
import { revfsDocumentsFolders } from './revfs-documents-folders';

/** How long a Documents folder waits for the file system to start before it says it has not. */
const FILE_SYSTEM_START_MS: number = 15_000;

const wallClock = (): number => Date.now();

export const agentRecentStore: RecentStore = chatRecentStore({ db: agentLocalDb, locks: webLocks(), now: wallClock });

/**
 * Recent, with a direct chat's and the scratchpad's documents read from their Documents folders
 * (documents-folder.ts). `peers` are the direct chats whose folders Recently opened lists.
 */
export function foldersRecentStore(peers: () => readonly bigint[]): RecentStore {
  return folderBackedRecentStore({ inner: agentRecentStore, folders: revfsDocumentsFolders(FILE_SYSTEM_START_MS), peers, now: wallClock });
}
