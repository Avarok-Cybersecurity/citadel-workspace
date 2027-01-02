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
import type { BarId } from './bars/bar-spec';
import { keptBarRecord, readKeptBar, type KeptBar } from './bars/kept-bar';
import { keptDeskRecord, readDeskRecord } from './desk-codec';
import type { DeskEntryKept } from './desk-memory';
import { withTheme, withoutTheme, type KeptLooks } from './looks/kept-looks';
import type { ThemePackage } from './looks/theme-format';
import type { Strip } from './strip';
import { EMPTY_RECORD, withMemory, withoutNodes, type DeskMemory, type DeskRecord, type KeptStyle } from './desk-memory';

/** What changed on an account's desktops since it was last written: written at once, so a window is never kept on two or on none. */
export interface DesksChange { readonly strip: Strip; readonly on: ReadonlyMap<string, DeskMemory>; /** Passing desktops that went. */ readonly dropped: readonly string[] }
export interface DesksPort {
  readonly key: string;
  /** What is kept of every desktop, closed ones too: the organisation shows where something was left open. */
  load(): Promise<{ readonly strip: Strip; readonly on: ReadonlyMap<string, DeskMemory> }>;
  save(change: DesksChange): Promise<void>;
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

/** The start bar an account chose, in a record of its own (bars/kept-bar.ts). */
export interface BarPort {
  readonly key: string;
  /** The id as it was chosen; null when this account has never chosen. */
  load(): Promise<KeptBar>;
  save(bar: BarId): Promise<void>;
}

export interface DeskStore {
  styleOf(account: bigint): StylePort;
  barOf(account: bigint): BarPort;
  /** Every desktop of this account and their order. */
  desksOf(account: bigint): DesksPort;
  /** Spaces deleted on their server: their desktops go, for every account here. */
  forgetNodes(nodeIds: readonly string[]): Promise<void>;
}

export interface DeskRecords {
  keyOf(account: bigint): string;
  /** The account's start-bar record: never the desktops' own. */
  barKeyOf(account: bigint): string;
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
    desksOf: (account: bigint): DesksPort => {
      const record: string = recordOf(account);
      return {
        key: record,
        load: async (): ReturnType<DesksPort['load']> => { const r: DeskRecord = await read(record); return { strip: r.strip, on: new Map(r.nodes.map((n: DeskEntryKept): [string, DeskMemory] => [n.node, n.memory])) }; },
        save: ({ strip, on, dropped }: DesksChange): Promise<void> => update(record, (r: DeskRecord): DeskRecord =>
          [...on].reduce((so: DeskRecord, [id, memory]: [string, DeskMemory]): DeskRecord => withMemory(so, id, memory, now()), { ...withoutNodes(r, new Set(dropped)), strip })),
      };
    },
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
    barOf: (account: bigint): BarPort => {
      if (account <= 0n) throw new Error(`a start bar is kept under a signed-in account, not cid ${account.toString()}`);
      const record: string = records.barKeyOf(account);
      return {
        key: record,
        // One that cannot be read is "never chose", and is left as it is until the person chooses.
        load: async (): Promise<KeptBar> => readKeptBar(await records.get(record)),
        save: (bar: BarId): Promise<void> => locks.run(record, (): Promise<void> => records.put(record, keptBarRecord(bar))),
      };
    },
    forgetNodes: async (nodeIds: readonly string[]): Promise<void> => {
      const gone: ReadonlySet<string> = new Set<string>(nodeIds);
      for (const key of await records.keys()) await update(key, (r: DeskRecord): DeskRecord => withoutNodes(r, gone));
    },
  };
}
