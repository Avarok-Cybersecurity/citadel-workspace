/** One browser in memory: what is stored in it, its locks and its tabs. Real sealing; only the browser's own stores are stood in for. */
import type { DraftStorage } from '@/lib/citadel-apps/text/text-drafts';
import type { InWindow } from '../suspended';
import { SuspendedApps } from '../suspended-apps';

export class Browser {
  readonly kept: Map<string, unknown> = new Map();
  readonly reports: string[] = [];
  refuses: boolean = false;
  private readonly locked: Set<string> = new Set();
  private readonly tabs: Set<() => void> = new Set();
  private n: number = 0;
  readonly storage: DraftStorage = {
    get: async (key: string): Promise<unknown> => this.kept.get(key),
    put: async (key: string, value: unknown): Promise<void> => { if (this.refuses) throw new Error('no room'); this.kept.set(key, value); },
    delete: async (key: string): Promise<void> => { this.kept.delete(key); },
    keys: async (prefix: string): Promise<string[]> => [...this.kept.keys()].filter((k: string): boolean => k.startsWith(prefix)),
  };
  /** A tab of it, for `account`. */
  tab(account: bigint): SuspendedApps {
    let mine: (() => void) | null = null;
    return new SuspendedApps(account, {
      storage: this.storage, now: (): number => 1_800_000_000_000 + this.n, newId: (): string => `e${(this.n += 1)}`, report: (what: string): void => { this.reports.push(what); },
      locks: {
        hold: async (name: string): Promise<(() => void) | null> => { if (this.locked.has(name)) return null; this.locked.add(name); return (): void => { this.locked.delete(name); }; },
        held: async (): Promise<readonly string[]> => [...this.locked],
      },
      tabs: { tell: (): void => { for (const each of this.tabs) if (each !== mine) each(); }, onTold: (run: () => void): void => { mine = run; this.tabs.add(run); } },
    });
  }
}

export const windowAt = (id: number, over: Partial<InWindow> = {}): InWindow => ({ place: { desk: 'd1', id }, title: 'Untitled', rect: { x: 1, y: 2, w: 300, h: 200 }, mode: 'normal', file: null, ...over });
