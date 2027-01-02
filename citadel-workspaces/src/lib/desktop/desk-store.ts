/**
 * Where an account's desktops are kept on this device: one record per account, through the
 * device-record seam (lib/document-replica-cache.ts) that keeps the account's other local state,
 * so it is sealed when the account's records are and goes when the account is removed. Nothing
 * here talks to the agent, a server or a peer.
 *
 * Each save is applied to the record as it stands, under a lock named for it, so two windows of
 * this browser on two spaces never overwrite each other's desktop.
 */
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import { keptDeskRecord, readDeskRecord } from './desk-codec';
import type { DeskEntryKept } from './desk-memory';
import { withTheme, withoutTheme, type KeptLooks } from './looks/kept-looks';
import type { ThemePackage } from './looks/theme-format';
import type { DeskWindow, WindowApp } from './window-types';
import { EMPTY_RECORD, memoryOf, withMemory, withoutNodes, type DeskMemory, type DeskRecord, type KeptStyle } from './desk-memory';

/** One space's desktop, for one account. */
export interface DeskPort {
  /** Which desktop: a port for the same one, rebuilt, has the same key. */
  readonly key: string;
  /** null when this account has never had its desktop open in this space. */
  load(): Promise<DeskMemory | null>;
  save(memory: DeskMemory): Promise<void>;
}

/** The style an account chose and the themes it installed, for all its desktops on this device. */
export interface StylePort {
  readonly key: string;
  /** Its style is null when this account has never chosen. */
  load(): Promise<KeptLooks>;
  save(style: KeptStyle): Promise<void>;
  /** Installs `theme` for this account; with `use`, its desktops draw it from now on. */
  install(theme: ThemePackage, use: boolean): Promise<void>;
  remove(themeId: string): Promise<void>;
}

export interface DeskStore {
  forNode(account: bigint, nodeId: string): DeskPort;
  styleOf(account: bigint): StylePort;
  /** What this account left open on each of its desktops here, by space: the map's tiles read it. */
  openOn(account: bigint): Promise<ReadonlyMap<string, readonly WindowApp[]>>;
  /** Spaces deleted on their server: their desktops go, for every account here. */
  forgetNodes(nodeIds: readonly string[]): Promise<void>;
}

export interface DeskRecords {
  keyOf(account: bigint): string;
  /** Every account's desktop record key on this device. */
  keys(): Promise<readonly string[]>;
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

export interface DeskStoreDeps {
  readonly records: DeskRecords;
  readonly locks: ExclusiveLocks;
  readonly now: () => number;
  /** Told when a kept record could not be read and was started again. */
  readonly report: (error: unknown) => void;
}

export function deskStore({ records, locks, now, report }: DeskStoreDeps): DeskStore {
  const read = async (key: string): Promise<DeskRecord> => {
    try {
      return readDeskRecord(await records.get(key));
    } catch (error: unknown) {
      report(error);
      return EMPTY_RECORD;
    }
  };
  const update = (key: string, step: (record: DeskRecord) => DeskRecord): Promise<void> => locks.run(key, async (): Promise<void> => {
    await records.put(key, keptDeskRecord(step(await read(key))));
  });
  const recordOf = (account: bigint): string => {
    if (account <= 0n) throw new Error(`a desktop is kept under a signed-in account, not cid ${account.toString()}`);
    return records.keyOf(account);
  };
  return {
    openOn: async (account: bigint): Promise<ReadonlyMap<string, readonly WindowApp[]>> => new Map((await read(recordOf(account))).nodes.map((n: DeskEntryKept): [string, WindowApp[]] => [n.node, [...n.memory.desk.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id).map((w: DeskWindow): WindowApp => w.app)])),
    styleOf: (account: bigint): StylePort => {
      const record: string = recordOf(account);
      return {
        key: record,
        load: async (): Promise<KeptLooks> => { const r: DeskRecord = await read(record); return { style: r.style, themes: r.themes }; },
        save: (style: KeptStyle): Promise<void> => update(record, (r: DeskRecord): DeskRecord => ({ ...r, style })),
        install: (theme: ThemePackage, use: boolean): Promise<void> => update(record, (r: DeskRecord): DeskRecord => {
          const kept: KeptLooks = withTheme({ style: r.style, themes: r.themes }, theme);
          return { ...r, themes: kept.themes, style: use ? { id: theme.id, plain: r.style?.plain ?? false } : kept.style };
        }),
        remove: (themeId: string): Promise<void> => update(record, (r: DeskRecord): DeskRecord => ({ ...r, ...withoutTheme({ style: r.style, themes: r.themes }, themeId) })),
      };
    },
    forNode: (account: bigint, nodeId: string): DeskPort => {
      const record: string = recordOf(account);
      return {
        key: `${record}\n${nodeId}`,
        load: async (): Promise<DeskMemory | null> => memoryOf(await read(record), nodeId),
        save: (memory: DeskMemory): Promise<void> => update(record, (r: DeskRecord): DeskRecord => withMemory(r, nodeId, memory, now())),
      };
    },
    forgetNodes: async (nodeIds: readonly string[]): Promise<void> => {
      const gone: ReadonlySet<string> = new Set<string>(nodeIds);
      for (const key of await records.keys()) await update(key, (r: DeskRecord): DeskRecord => withoutNodes(r, gone));
    },
  };
}
