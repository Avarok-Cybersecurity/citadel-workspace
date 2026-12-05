/**
 * A browser-wide exclusive lock for tests in jsdom and Node 20, which have no Web Locks API: a
 * FIFO per name, as the Web Locks API's exclusive mode grants it.
 */
import type { ExclusiveLocks } from '@/lib/storage/web-locks';

export function memoryExclusiveLocks(): ExclusiveLocks {
  const tails: Map<string, Promise<void>> = new Map<string, Promise<void>>();
  return {
    run: <T>(name: string, step: () => Promise<T>): Promise<T> => {
      const next: Promise<T> = (tails.get(name) ?? Promise.resolve()).then(step);
      tails.set(name, next.then((): void => undefined, (): void => undefined));
      return next;
    },
  };
}
