/**
 * The windows and tabs of this browser that share one saved file list: one writes it at a time, and
 * the others are told, so none writes an older list over a newer one. Without locks or channels (a
 * browser that has neither) each window is on its own, as before.
 */
const NAME: string = 'citadel-server-files';
const locks: LockManager | undefined = globalThis.navigator?.locks as LockManager | undefined;
const channel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME);

/** Runs `change` of `account`'s files while no other window runs one, then tells the others. */
export async function aloneInBrowser<T>(account: bigint, change: () => Promise<T>): Promise<T> {
  const done: T = locks === undefined ? await change() : await locks.request(`${NAME}:${account.toString()}`, change) as T;
  channel?.postMessage(account);
  return done;
}

/** Hears of each change another window made. */
export function onOtherWindow(heard: (account: bigint) => void): void {
  channel?.addEventListener('message', (e: MessageEvent<unknown>): void => { if (typeof e.data === 'bigint') heard(e.data); });
}
