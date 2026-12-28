/**
 * A recovery whose window was reloaded, or that a phone dropped in the background: the session
 * goes on in the agent, but the page that showed it is gone, and only the phrase opens it again.
 *
 * This browser keeps whose recovery is open, on which server, and whether the other devices were
 * signed out; never the phrase. The window showing it holds a Web Lock, which the browser frees
 * with the window, so a note nobody holds is a recovery that was interrupted, and a second window
 * beside an open one is told nothing.
 */
import { dbDelete, dbGet, dbPut } from '@/lib/storage-utils';

export interface OpenRecovery {
  username: string;
  serverAddress: string;
  devicesSignedOut: boolean;
}

export interface OpenRecoveryDeps {
  read(): Promise<unknown>;
  write(note: OpenRecovery): Promise<void>;
  clear(): Promise<void>;
  /** Holds the browser-wide lock until the release it resolves to is called. */
  hold(): Promise<() => void>;
  /** Whether a window holds it. Asked without taking it: a page asks from two places at once. */
  held(): Promise<boolean>;
}

function isOpenRecovery(value: unknown): value is OpenRecovery {
  if (typeof value !== 'object' || value === null) return false;
  const v: { [K in keyof OpenRecovery]?: unknown } = value;
  return typeof v.username === 'string' && typeof v.serverAddress === 'string' && typeof v.devicesSignedOut === 'boolean';
}

/** This window shows `recovery`. The answer stops holding it, and leaves the note. */
export async function showRecovery(deps: OpenRecoveryDeps, { username, serverAddress, devicesSignedOut }: OpenRecovery): Promise<() => void> {
  await deps.write({ username, serverAddress, devicesSignedOut });
  return deps.hold();
}

/** The recovery a window was showing when it went away; null when there is none, or a window still shows it. */
export async function interruptedRecovery(deps: OpenRecoveryDeps): Promise<OpenRecovery | null> {
  const note: unknown = await deps.read();
  if (!isOpenRecovery(note)) return null;
  return (await deps.held()) ? null : note;
}

const NOTE: string = 'recovery:open';

export const browserOpenRecovery: OpenRecoveryDeps = {
  read: (): Promise<unknown> => dbGet('keyValue', NOTE),
  write: (note: OpenRecovery): Promise<void> => dbPut('keyValue', NOTE, note),
  clear: (): Promise<void> => dbDelete('keyValue', NOTE),
  hold: (): Promise<() => void> => new Promise<() => void>((resolve: (release: () => void) => void, reject: (reason: unknown) => void): void => {
    const locks: LockManager | undefined = navigator.locks;
    // An old browser cannot tell its windows apart: the note alone decides.
    if (!locks) { resolve((): void => undefined); return; }
    locks.request(NOTE, (): Promise<void> => new Promise<void>((release: () => void): void => resolve(release))).catch(reject);
  }),
  held: async (): Promise<boolean> => {
    const locks: LockManager | undefined = navigator.locks;
    if (!locks) return false;
    return ((await locks.query()).held ?? []).some((lock: LockInfo): boolean => lock.name === NOTE);
  },
};
