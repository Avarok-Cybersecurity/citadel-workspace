/**
 * The documents opened in a direct chat or the scratchpad are kept in that place's /Documents
 * folder (lib/revfs/live-documents.ts), one entry per document; the folder is their only record.
 * This puts it behind the recent store's interface, so a chat's Recent menu and the file manager's
 * Recently opened read the folder without knowing it: documents in those places come from the
 * folder, files and a node channel's documents still from the store underneath. A node channel
 * has no storage of its own to hold a folder. Pure (SBIO): the folders are a port.
 */
import { RECENT_LIMIT, type Opening, type OpenedRecord } from './recent-items';
import type { RecentPort, RecentStore } from './recent-store';
import type { ChatPlace } from './chat-place';
import type { OpenedAcross } from './recent-index';

export type FolderPlace = Extract<ChatPlace, { readonly kind: 'peer' | 'scratchpad' }>;

export interface FolderDocument {
  readonly id: string;
  readonly title: string;
  /** Wall-clock milliseconds. */
  readonly openedAt: number;
}

export interface DocumentsFolders {
  /** Keeps the document's one entry in the place's folder, as opened at `at`. */
  keep(account: bigint, place: FolderPlace, doc: { readonly id: string; readonly title: string }, at: number): Promise<void>;
  /** The place's folder, last opened first. */
  list(account: bigint, place: FolderPlace): Promise<readonly FolderDocument[]>;
}

export interface FolderBackedDeps {
  readonly inner: RecentStore;
  readonly folders: DocumentsFolders;
  /** The direct chats whose folders Recently opened reads. */
  readonly peers: () => readonly bigint[];
  readonly now: () => number;
}

const hasFolder = (place: ChatPlace): place is FolderPlace => place.kind === 'peer' || place.kind === 'scratchpad';

const asRecords = (docs: readonly FolderDocument[]): OpenedRecord[] =>
  docs.map((d: FolderDocument): OpenedRecord => ({ kind: 'document', id: d.id, title: d.title, openedAt: d.openedAt }));

function newest<T extends OpenedRecord>(items: readonly T[]): T[] {
  return [...items].sort((a: T, b: T): number => b.openedAt - a.openedAt).slice(0, RECENT_LIMIT);
}

export function folderBackedRecentStore({ inner, folders, peers, now }: FolderBackedDeps): RecentStore {
  return {
    forChat: (account: bigint, place: ChatPlace): RecentPort => {
      const kept: RecentPort = inner.forChat(account, place);
      if (!hasFolder(place)) return kept;
      return {
        list: async (): Promise<readonly OpenedRecord[]> => {
          const [docs, rest] = await Promise.all([folders.list(account, place), kept.list()]);
          return newest([...asRecords(docs), ...rest.filter((r: OpenedRecord): boolean => r.kind === 'file')]);
        },
        noteOpened: async (opening: Opening): Promise<void> => {
          if (opening.kind === 'file') return kept.noteOpened(opening);
          const title: string | null = opening.title
            ?? (await folders.list(account, place)).find((d: FolderDocument): boolean => d.id === opening.id)?.title
            ?? null;
          if (title !== null) await folders.keep(account, place, { id: opening.id, title }, now());
        },
      };
    },
    across: async (account: bigint): Promise<readonly OpenedAcross[]> => {
      const places: FolderPlace[] = [{ kind: 'scratchpad', cid: account }, ...peers().map((cid: bigint): FolderPlace => ({ kind: 'peer', cid }))];
      const [kept, ...listed] = await Promise.all([inner.across(account), ...places.map((p: FolderPlace) => folders.list(account, p))]);
      const fromFolders: OpenedAcross[] = places.flatMap((place: FolderPlace, i: number): OpenedAcross[] =>
        asRecords(listed[i] ?? []).map((r: OpenedRecord): OpenedAcross => ({ ...r, place })));
      // A document a folder place's store list still names is from before the folder: the folder answers for it.
      return newest([...fromFolders, ...kept.filter((r: OpenedAcross): boolean => r.kind === 'file' || !hasFolder(r.place))]);
    },
  };
}
