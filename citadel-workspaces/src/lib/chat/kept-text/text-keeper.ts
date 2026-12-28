/**
 * Keeps what this window has typed and not sent, so that closing the browser loses none of it.
 *
 * Each save writes all this window has for an account in place of what it had there, beside what
 * other windows keep. An account that opens here takes over what windows that are gone left; what a
 * window still open has stays its own, so that no message is offered for Retry in two places.
 * Nothing here sends anything.
 *
 * Pure over its records, locks and the chats' memory (SBIO); kept-text-wiring.ts hands in the page's.
 */
import { canonicalAddress, sameAddress } from '@/lib/sessions/same-server';
import type { KeptRecords, OwnedItem, TextAccount, TextItem } from './kept-record';

/** The chats' own memory. */
export interface TextMemory {
  of(account: TextAccount): readonly TextItem[];
  /** False when it has other text in that place: the kept one waits for another time. */
  putBack(account: TextAccount, item: TextItem): boolean;
  drop(cid: bigint): void;
  /** Whether it has text of no account in `accounts`. */
  hasOther(accounts: readonly TextAccount[]): boolean;
}

export interface TextWindows {
  /** This window's name, held for its life; `returned` when a reload brought it back. */
  self(): Promise<{ readonly name: string; readonly returned: boolean }>;
  open(): Promise<ReadonlySet<string>>;
  /** Runs `step` while no window of this browser runs another. */
  exclusive<T>(step: () => Promise<T>): Promise<T>;
}

export interface TextKeeperDeps {
  readonly records: KeptRecords;
  readonly windows: TextWindows;
  readonly memory: TextMemory;
  /** Text came back into memory. */
  onReturned(): void;
  /** Whether all of this window's text is on the device now. */
  onKept(all: boolean): void;
  /** This browser could not keep it. */
  onCannot(error: unknown): void;
}

export interface TextKeeper {
  /** The account runs in this window. */
  open(account: TextAccount): Promise<void>;
  /** Something was typed, sent or removed: kept once this settles. */
  changed(): Promise<void>;
  /** Signed out or removed: nothing of it stays here or on the device. */
  forget(account: TextAccount): Promise<void>;
}

export function textKeeper({ records, windows, memory, onReturned, onKept, onCannot }: TextKeeperDeps): TextKeeper {
  const accounts: Map<bigint, TextAccount> = new Map<bigint, TextAccount>();
  /** What is on the device of each, as last written. */
  const written: Map<bigint, string> = new Map<bigint, string>();
  const takenOver: Set<string> = new Set<string>();
  let last: Promise<void> = Promise.resolve();
  let queued: Promise<void> | null = null;

  const inTurn = (step: () => Promise<void>): Promise<void> => {
    last = last.then(step).catch((error: unknown): void => { onKept(false); onCannot(error); });
    return last;
  };

  const write = async (account: TextAccount, others: readonly OwnedItem[], owner: string): Promise<void> => {
    const mine: readonly TextItem[] = memory.of(account);
    await records.save(account, [...others, ...mine.map((item: TextItem): OwnedItem => ({ ...item, owner }))]);
    written.set(account.cid, JSON.stringify(mine));
  };

  const saveAll = async (): Promise<void> => {
    for (const account of [...accounts.values()]) {
      const now: string = JSON.stringify(memory.of(account));
      if (now === (written.get(account.cid) ?? '[]')) continue;
      const { name } = await windows.self();
      await windows.exclusive(async (): Promise<void> => {
        await write(account, (await records.load(account)).filter((i: OwnedItem): boolean => i.owner !== name), name);
      });
    }
    const all: readonly TextAccount[] = [...accounts.values()];
    onKept(!memory.hasOther(all) && all.every((a: TextAccount): boolean => JSON.stringify(memory.of(a)) === (written.get(a.cid) ?? '[]')));
  };

  const takeOver = async (account: TextAccount): Promise<void> => {
    const { name, returned } = await windows.self();
    const id: string = `${account.cid.toString()}@${canonicalAddress(account.server)}`;
    const first: boolean = !takenOver.has(id);
    let back: number = 0;
    await windows.exclusive(async (): Promise<void> => {
      const kept: readonly OwnedItem[] = await records.load(account);
      const open: ReadonlySet<string> = await windows.open();
      const others: OwnedItem[] = [];
      // The newest first: it is the one a chat has room for.
      for (const item of [...kept].reverse()) {
        if (item.owner === name) {
          if (first && returned && memory.putBack(account, item)) back += 1;
        } else if (open.has(item.owner) || !memory.putBack(account, item)) others.unshift(item);
        else back += 1;
      }
      if (kept.length > 0) await write(account, others, name);
    });
    takenOver.add(id);
    if (back > 0) onReturned();
  };

  const changed = (): Promise<void> => {
    onKept(false);
    // One waiting save covers everything changed before it runs.
    queued ??= inTurn((): Promise<void> => { queued = null; return saveAll(); });
    return queued;
  };

  return {
    open: (account: TextAccount): Promise<void> => inTurn(async (): Promise<void> => {
      const before: TextAccount | undefined = accounts.get(account.cid);
      if (before !== undefined && !sameAddress(before.server, account.server)) {
        // Another workspace's account under the same number: what is in memory is not its own.
        await saveAll();
        memory.drop(account.cid);
        written.delete(account.cid);
      }
      accounts.set(account.cid, account);
      await takeOver(account);
      await saveAll();
    }),
    changed,
    forget: (account: TextAccount): Promise<void> => {
      const here: TextAccount | undefined = accounts.get(account.cid);
      if (here === undefined || sameAddress(here.server, account.server)) {
        accounts.delete(account.cid);
        memory.drop(account.cid);
      }
      // After whatever is being written for it now.
      return inTurn(async (): Promise<void> => {
        await windows.exclusive((): Promise<void> => records.save(account, []));
        written.delete(account.cid);
      });
    },
  };
}
