/**
 * Where a signed-out visitor was going, held across sign-in.
 *
 * Kept by the workspace loader as it leaves a signed-in page for sign-in, the agent or the server
 * picker (leave.ts), and by `?continue=<path>` for links made outside the page (captured at boot,
 * boot-links.ts). Taken once, by the one function every post-sign-in path calls
 * (share/resolve-here.ts `resolvePendingRedirect`), after any secure link.
 *
 * Only a destination (destinations.ts) is kept, checked going in and again coming out, so a
 * tampered stored value never becomes a navigation. sessionStorage, so it is this tab's and a
 * reload during sign-in keeps it. Storage and the clock are passed in: no I/O of its own.
 */
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';
import { isDestination } from './destinations';

export const RETURN_PARAM: 'continue' = 'continue';
const STORAGE_KEY: string = 'citadel.pending-destination';

/**
 * How long a kept destination is honoured. Long enough for a sign-in that first installs or
 * starts the agent; short enough that a tab left on the server picker and used tomorrow does not
 * jump to yesterday's page when the workspace loads.
 */
export const DESTINATION_MAX_AGE_MS: number = 60 * 60 * 1000;

/** Keeps `path` if it is a destination. Whether it was kept. */
export function keepDestination(path: string, storage: HandoffStorage | null, nowMs: number): boolean {
  if (storage === null || !isDestination(path, 'any')) return false;
  try {
    storage.setItem(STORAGE_KEY, `${nowMs}\n${path}`);
    return true;
  } catch {
    return false;
  }
}

function read(storage: HandoffStorage | null, nowMs: number): string | null {
  if (storage === null) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const newline: number = raw.indexOf('\n');
  const keptAt: number = Number(raw.slice(0, newline));
  const path: string = raw.slice(newline + 1);
  const fresh: boolean = newline > 0 && Number.isSafeInteger(keptAt) && nowMs - keptAt <= DESTINATION_MAX_AGE_MS && keptAt <= nowMs;
  return fresh && isDestination(path, 'any') ? path : null;
}

export function forgetDestination(storage: HandoffStorage | null): void {
  if (storage === null) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to forget where storage cannot be reached.
  }
}

/** The destination waiting, left in place; null when none, stale or not a destination. */
export function peekDestination(storage: HandoffStorage | null, nowMs: number): string | null {
  const path: string | null = read(storage, nowMs);
  if (path === null) forgetDestination(storage);
  return path;
}

/** The destination waiting, removed so it is used once. */
export function takeDestination(storage: HandoffStorage | null, nowMs: number): string | null {
  const path: string | null = read(storage, nowMs);
  forgetDestination(storage);
  return path;
}

/**
 * At boot: if the address carries `return`, keep it when it is exactly one destination, and take
 * the key out of the address either way. `replaceSearch` receives the query string to put back,
 * without its `?`.
 */
export function captureReturn(search: string, storage: HandoffStorage | null, replaceSearch: (search: string) => void, nowMs: number): void {
  const params: URLSearchParams = new URLSearchParams(search);
  if (!params.has(RETURN_PARAM)) return;
  const values: string[] = params.getAll(RETURN_PARAM);
  params.delete(RETURN_PARAM);
  replaceSearch(params.toString());
  // A `?continue=` that is not kept is refused by design (not a destination of this app); the
  // visitor then lands where sign-in would have taken them anyway.
  if (values.length !== 1 || !keepDestination(values[0], storage, nowMs)) debugLog('Destinations', 'a ?continue= was refused');
}
