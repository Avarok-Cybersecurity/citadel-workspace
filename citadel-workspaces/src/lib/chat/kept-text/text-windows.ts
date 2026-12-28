/**
 * The windows of this browser that keep text, told apart by a Web Lock each holds for its life: the
 * browser releases it when the window closes or crashes. The name waits in the tab's storage, so a
 * reload is the same window again; a duplicated tab finds the name held and takes one of its own.
 */
import type { HandoffStorage } from '../draft-handoff';
import type { TextWindows } from './text-keeper';

export const WINDOW_NAME_KEY: string = 'citadel:typing-window';
const PREFIX: string = 'citadel:typing-window:';
const RECORD: string = 'citadel:kept-text';
/** A page that reloads lets its locks go as it is torn down, which may end after the next has begun. */
const HANDED_ON_WITHIN_MS: number = 1_000;

/** `locks` is absent in a browser without them: then no window can be told from another, and nothing is kept. */
export function textWindows(locks: LockManager | undefined, tab: HandoffStorage | null): TextWindows {
  const needed = (): LockManager => {
    if (locks === undefined) throw new Error('This browser has no Web Locks API, so what its windows keep cannot be told apart');
    return locks;
  };
  const hold = (name: string, signal: AbortSignal): Promise<boolean> => new Promise<boolean>((resolve): void => {
    needed().request(PREFIX + name, { signal }, (): Promise<void> => {
      resolve(true);
      return new Promise<void>((): void => undefined);
    }).catch((): void => resolve(false));
  });
  const take = async (): Promise<{ readonly name: string; readonly returned: boolean }> => {
    const before: string | null = tab?.getItem(WINDOW_NAME_KEY) ?? null;
    if (before !== null && await hold(before, AbortSignal.timeout(HANDED_ON_WITHIN_MS))) return { name: before, returned: true };
    const name: string = crypto.randomUUID();
    if (!await hold(name, new AbortController().signal)) throw new Error('This window could not hold its own lock');
    tab?.setItem(WINDOW_NAME_KEY, name);
    return { name, returned: false };
  };
  let self: ReturnType<typeof take> | null = null;
  return {
    self: (): ReturnType<typeof take> => (self ??= take()),
    open: async (): Promise<ReadonlySet<string>> => {
      const { held }: LockManagerSnapshot = await needed().query();
      return new Set<string>((held ?? []).flatMap(({ name }: LockInfo): string[] => (name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : [])));
    },
    exclusive: async <T>(step: () => Promise<T>): Promise<T> => needed().request(RECORD, step),
  };
}
