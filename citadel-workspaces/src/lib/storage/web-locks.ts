/**
 * A browser-wide exclusive lock by name: the windows (tabs) of one browser share the agent's
 * LocalDB, which answers only get and set, so a read-modify-write takes its turn across them.
 * Used by chat documents (lib/cdoc/chat/chat-tabs.ts) and a chat's Recent list.
 */

/** A browser-wide exclusive lock by name (the Web Locks API's default mode). */
export interface ExclusiveLocks {
  run<T>(name: string, step: () => Promise<T>): Promise<T>;
}

/** The Web Locks API, looked up at each turn. Its absence fails that turn, never "this window is the only writer". */
export function webLocks(): ExclusiveLocks {
  return {
    run: async <T>(name: string, step: () => Promise<T>): Promise<T> => {
      const locks: LockManager | undefined = typeof navigator === 'undefined' ? undefined : navigator.locks;
      if (!locks) throw new Error('This browser has no Web Locks API, so two windows could write the same record over each other');
      // The step's promise is the lock's: held until it settles; request() answers with its outcome.
      return await locks.request(name, step);
    },
  };
}
