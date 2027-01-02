/**
 * The apps one account has suspended on this device, live: read once, written as they change, and
 * agreed between the tabs of this browser. Each entry is one sealed record (lib/sealed-secret.ts),
 * bound to the account. The instance that runs from an entry holds its lock, so no other tab
 * starts from it, writes over it or shows it as suspended; a tab that ends lets go of its locks.
 */
import { decode as cborDecode, encode as cborEncode } from 'cbor-x';
import { openSecret, sealSecret, type SealedSlot } from '@/lib/sealed-secret';
import { dropDraftsOf, type DraftStorage } from '@/lib/citadel-apps/text/text-drafts';
import { NOTHING_SUSPENDED, placeKey, readEntry, startsFor, type InWindow, type KeptState, type Place, type Suspended, type SuspendedEntry, type Trouble } from './suspended';

export interface LocksPort {
  /** Holds `name` until the answer is called; null when another holds it. */
  readonly hold: (name: string) => Promise<(() => void) | null>;
  /** The names held in any tab. */
  readonly held: () => Promise<readonly string[]>;
}
/** The other tabs of this browser. */
export interface TabsPort { readonly tell: () => void; readonly onTold: (run: () => void) => void }
export interface SuspendedDeps {
  readonly storage: DraftStorage;
  readonly locks: LocksPort;
  readonly tabs: TabsPort;
  readonly now: () => number;
  readonly newId: () => string;
  readonly report: (what: string, detail: unknown) => void;
}

export interface AppOf { readonly appId: string; readonly appName: string; readonly appVersion: string }

/** One instance's own entry, for as long as it runs. */
export interface HeldEntry {
  readonly id: string;
  /** What it starts from; null for a fresh start. */
  readonly found: SuspendedEntry | null;
  /** Keeps `kept` in place of what was kept before. Settles once it is written. */
  readonly keep: (kept: KeptState | null, tooltip: string, trouble: Trouble | null) => Promise<void>;
  /** Says what went wrong, of what was kept last; false when nothing was. */
  readonly trouble: (what: Trouble | null) => Promise<boolean>;
  /** The instance stopped with nothing left to keep. */
  readonly clear: () => Promise<void>;
  /** It does not run any more. */
  readonly release: () => void;
}

const prefixOf = (account: bigint): string => `app-suspended:of:${account.toString()}:`;
const lockOf = (account: bigint, id: string): string => `citadel-${prefixOf(account)}${id}`;
const slotOf = (account: bigint, id: string): SealedSlot => ({ keyId: 'app-suspended:key', id: `${prefixOf(account)}${id}`, purpose: `citadel-${prefixOf(account)}${id}` });
/** What its text fields keep belongs to an entry, not to a name two windows may share. */
export const draftScopeOf = (id: string): string => `window:${id}`;

export class SuspendedApps {
  private now: Suspended = NOTHING_SUSPENDED;
  private readonly listeners: Set<() => void> = new Set();
  private readonly mine: Map<string, () => InWindow> = new Map();
  /** An instance of this page that is on its way out: its window waits for it. */
  private readonly leaving: Map<Promise<void>, () => InWindow> = new Map();
  private turn: Promise<void> = Promise.resolve();
  readonly ready: Promise<void>;

  constructor(private readonly account: bigint, private readonly deps: SuspendedDeps) {
    deps.tabs.onTold((): void => { this.refresh(); });
    this.ready = this.read().catch((error: unknown): void => deps.report('[desktop] what was suspended could not be read', error));
  }

  readonly snapshot = (): Suspended => this.now;
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return (): void => { this.listeners.delete(listener); }; };
  readonly refresh = (): void => { this.read().catch((error: unknown): void => this.deps.report('[desktop] what was suspended could not be read', error)); };

  /** What the app in the window `in()` starts from: what was kept in that window, or nothing. */
  async claim(of: AppOf, where: () => InWindow): Promise<HeldEntry> {
    const window: string = placeKey(where().place);
    await Promise.all([...this.leaving].flatMap(([until, from]: [Promise<void>, () => InWindow]): readonly Promise<void>[] => (placeKey(from().place) === window ? [until] : [])));
    await this.read();
    const { place, file }: InWindow = where();
    for (const entry of startsFor(this.now.entries, place, of.appId, file)) {
      const letGo: (() => void) | null = await this.deps.locks.hold(lockOf(this.account, entry.id));
      if (letGo !== null) return this.held(of, where, entry, entry.id, letGo);
    }
    const id: string = this.deps.newId();
    return this.held(of, where, null, id, await this.deps.locks.hold(lockOf(this.account, id)) ?? ((): void => undefined));
  }

  /** `until`: an instance of this page is closing, and may leave something in its window. */
  expect(until: Promise<void>, from: () => InWindow): void {
    this.leaving.set(until, from);
    void until.finally((): void => { this.leaving.delete(until); });
  }

  /** The window its app is started in again. Settles once that is written. */
  put(id: string, place: Place): Promise<void> { return this.change(id, (e: SuspendedEntry): SuspendedEntry => ({ ...e, place, trouble: e.trouble === 'unreadable' ? null : e.trouble })); }

  /** The person wants none of it. */
  async drop(entry: SuspendedEntry): Promise<void> {
    await this.forget(entry.id, entry.appId);
  }

  /** A window of this page went to another desktop, or has another name or size: its entry says where. */
  async follow(): Promise<void> {
    for (const [id, where] of [...this.mine]) {
      const entry: SuspendedEntry | undefined = this.entry(id);
      const at: InWindow = where();
      if (entry === undefined) { if (this.now.here.get(placeKey(at.place)) !== id) this.tell({ here: this.hereNow() }); continue; }
      if (placeKey(entry.place) !== placeKey(at.place) || entry.file !== at.file) await this.change(id, (e: SuspendedEntry): SuspendedEntry => ({ ...e, place: at.place, file: at.file }));
    }
  }

  private held(of: AppOf, where: () => InWindow, found: SuspendedEntry | null, id: string, letGo: () => void): HeldEntry {
    this.mine.set(id, where);
    this.tell({ here: this.hereNow(), running: new Set([...this.now.running, id]) });
    return {
      id, found,
      keep: (kept: KeptState | null, tooltip: string, trouble: Trouble | null): Promise<void> => this.inTurn(async (): Promise<void> => {
        const { place, title, rect, mode, file }: InWindow = where();
        // Its own copy: the app's bytes may be another realm's, which cbor does not know as bytes.
        await this.write({ id, ...of, place, title, rect, mode, file, kept: kept === null ? null : { version: kept.version, bytes: Uint8Array.from(kept.bytes) }, tooltip, trouble, at: this.deps.now() });
      }),
      trouble: async (what: Trouble | null): Promise<boolean> => {
        await this.turn;
        const entry: SuspendedEntry | undefined = this.entry(id);
        if (entry === undefined) return false;
        if (entry.trouble !== what) await this.change(id, (e: SuspendedEntry): SuspendedEntry => ({ ...e, trouble: what }));
        return true;
      },
      clear: (): Promise<void> => this.forget(id, of.appId),
      release: (): void => {
        if (!this.mine.delete(id)) return;
        letGo();
        this.tell({ here: this.hereNow(), running: new Set([...this.now.running].filter((r: string): boolean => r !== id)) });
        this.deps.tabs.tell();
      },
    };
  }

  private entry(id: string): SuspendedEntry | undefined { return this.now.entries.find((e: SuspendedEntry): boolean => e.id === id); }
  private hereNow(): ReadonlyMap<string, string> { return new Map([...this.mine].map(([id, where]: [string, () => InWindow]): [string, string] => [placeKey(where().place), id])); }

  private async change(id: string, to: (e: SuspendedEntry) => SuspendedEntry): Promise<void> {
    await this.inTurn(async (): Promise<void> => {
      const entry: SuspendedEntry | undefined = this.entry(id);
      if (entry !== undefined) await this.write(to(entry));
    });
  }

  private async write(entry: SuspendedEntry): Promise<void> {
    await sealSecret(this.deps.storage, slotOf(this.account, entry.id), cborEncode(entry));
    this.tell({ entries: [...this.now.entries.filter((e: SuspendedEntry): boolean => e.id !== entry.id), entry] });
    this.deps.tabs.tell();
  }

  private forget(id: string, appId: string): Promise<void> {
    return this.inTurn(async (): Promise<void> => {
      await this.deps.storage.delete(slotOf(this.account, id).id);
      await dropDraftsOf(this.deps.storage, this.account, appId, draftScopeOf(id));
      this.tell({ entries: this.now.entries.filter((e: SuspendedEntry): boolean => e.id !== id) });
      this.deps.tabs.tell();
    });
  }

  /** Writes follow one another in the order asked; one that fails is its asker's to hear of. */
  private inTurn(run: () => Promise<void>): Promise<void> {
    const mine: Promise<void> = this.turn.then(run);
    this.turn = mine.catch((): void => undefined);
    return mine;
  }

  private read(): Promise<void> {
    return this.inTurn(async (): Promise<void> => {
      const prefix: string = prefixOf(this.account);
      const ids: readonly string[] = (await this.deps.storage.keys(prefix)).map((key: string): string => key.slice(prefix.length));
      const entries: readonly (SuspendedEntry | null)[] = await Promise.all(ids.map(async (id: string): Promise<SuspendedEntry | null> => {
        try {
          const bytes: Uint8Array | null = await openSecret(this.deps.storage, slotOf(this.account, id));
          return bytes === null ? null : readEntry(cborDecode(bytes));
        } catch (error) {
          this.deps.report('[desktop] one suspended app could not be read', error);
          return null;
        }
      }));
      const lock: string = lockOf(this.account, '');
      const running: readonly string[] = (await this.deps.locks.held()).filter((n: string): boolean => n.startsWith(lock)).map((n: string): string => n.slice(lock.length));
      this.tell({ entries: entries.filter((e: SuspendedEntry | null): e is SuspendedEntry => e !== null), running: new Set([...running, ...this.mine.keys()]) });
    });
  }

  private tell(part: Partial<Suspended>): void {
    this.now = { ...this.now, ...part };
    for (const listener of [...this.listeners]) listener();
  }
}

/** The account signed out of this browser: nothing it suspended stays on it. */
export async function forgetSuspendedOf(storage: DraftStorage, account: bigint): Promise<void> {
  await Promise.all((await storage.keys(prefixOf(account))).map((id: string): Promise<void> => storage.delete(id)));
}
