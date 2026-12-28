import { exportDrafts, importDrafts } from './draft-store';
import { debugLog } from '@/lib/debug-config';
import { pageReload, sayPageReloads } from '@/lib/page-reload';

/**
 * Carry drafts, and what else a chat registers here (chat-carry.ts), across a reload the app asks for.
 *
 * The update banner and the superseded-chunk recovery both reload the page, and
 * drafts live in memory (draft-store), so either one silently threw away a
 * half-written message. Now the drafts go into sessionStorage immediately
 * before that reload, and the next load takes them back and deletes the entry
 * on first read — so they exist outside memory only across that one reload,
 * only in this tab, and never for a reload the app did not start.
 */
export const DRAFT_HANDOFF_KEY: string = 'citadel:draft-handoff';

/** The part of `Storage` this needs, so a test can hand in its own. */
export type HandoffStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function isEntry(value: unknown): value is [string, string] {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string';
}

/** Drafts are plain strings, so JSON carries them exactly; no CID is involved. */
export function stashDrafts(storage: HandoffStorage, entries: ReadonlyArray<readonly [string, string]>): void {
  if (entries.length === 0) {
    storage.removeItem(DRAFT_HANDOFF_KEY);
    return;
  }
  storage.setItem(DRAFT_HANDOFF_KEY, JSON.stringify(entries));
}

/** Read and delete. Anything that is not the shape written above is discarded. */
export function takeStashedDrafts(storage: HandoffStorage): Array<[string, string]> {
  const raw: string | null = storage.getItem(DRAFT_HANDOFF_KEY);
  storage.removeItem(DRAFT_HANDOFF_KEY);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error: unknown) {
    debugLog('DraftHandoff', 'Discarding an unreadable draft handoff', error);
    return [];
  }
  return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
}

/**
 * sessionStorage, or null where the browser refuses it (blocked site data, some
 * private modes). Drafts are then lost on reload, as they always were before.
 */
export function browserSessionStorage(): HandoffStorage | null {
  try {
    return window.sessionStorage;
  } catch (error: unknown) {
    debugLog('DraftHandoff', 'sessionStorage is unavailable', error);
    return null;
  }
}

/** One kind of thing a reload carries. */
export interface CarriedPart {
  /** Where it waits in sessionStorage. */
  readonly key: string;
  /** What the next load needs; null when there is nothing. */
  readonly text: () => string | null;
  /** Whether something the person wrote would be gone if `text` could not be kept. */
  readonly losesText: () => boolean;
  /** Whether `text` holds all of it. */
  readonly whole: () => boolean;
  /** Puts back what `text` gave. */
  readonly restore: (raw: string) => void;
}

const parts: Set<CarriedPart> = new Set<CarriedPart>();

function takeBack(storage: HandoffStorage, part: CarriedPart): void {
  try {
    const raw: string | null = storage.getItem(part.key);
    storage.removeItem(part.key);
    if (raw !== null) part.restore(raw);
  } catch (error: unknown) {
    debugLog('DraftHandoff', `Could not restore ${part.key} after a reload`, error);
  }
}

/**
 * Has every reload from here on carry `part` too, and puts back what the last one left of it. Called by
 * the code that owns it as it loads, so the landing page carries none of that code; until then what was
 * left stays in the tab's storage.
 */
export function carryAcrossReload(part: CarriedPart): void {
  parts.add(part);
  const storage: HandoffStorage | null = browserSessionStorage();
  if (storage !== null) takeBack(storage, part);
}

const losesText = (): boolean => exportDrafts().length > 0 || [...parts].some((p: CarriedPart): boolean => p.losesText());

/** Leaves drafts and every registered part for the next load of this tab. False: a reload now would lose some of it. */
export function stashForReload(storage: HandoffStorage | null): boolean {
  if (storage === null) return !losesText();
  try {
    stashDrafts(storage, exportDrafts());
    for (const part of parts) {
      const text: string | null = part.text();
      if (text === null) storage.removeItem(part.key);
      else storage.setItem(part.key, text);
    }
    return [...parts].every((p: CarriedPart): boolean => p.whole());
  } catch (error: unknown) {
    debugLog('DraftHandoff', 'Could not stash what is unsent before reloading', error);
    return !losesText();
  }
}

/** Whether a reload the app makes by itself would keep everything typed: asked before it, leaving nothing behind. */
export function reloadKeepsText(storage: HandoffStorage | null): boolean {
  const kept: boolean = stashForReload(storage);
  try {
    storage?.removeItem(DRAFT_HANDOFF_KEY);
    for (const part of parts) storage?.removeItem(part.key);
  } catch (error: unknown) {
    debugLog('DraftHandoff', 'Could not clear the trial handoff', error);
  }
  return kept;
}

const PROBE_KEY: string = 'citadel:handoff-probe';

/** Whether this tab's storage would hold anything at all. */
export function storageTakes(storage: HandoffStorage | null): boolean {
  try {
    storage?.setItem(PROBE_KEY, '1');
    storage?.removeItem(PROBE_KEY);
    return storage !== null;
  } catch (error: unknown) {
    debugLog('DraftHandoff', 'sessionStorage takes nothing', error);
    return false;
  }
}

/** Stash this tab's drafts, then run `reload`, which may first wait for a new worker and ends in `reloadPage`. */
export function reloadKeepingDrafts(storage: HandoffStorage | null, reload: () => void): void {
  try {
    if (storage !== null) stashDrafts(storage, exportDrafts());
  } catch (error: unknown) {
    // Quota or a revoked storage: the reload the person asked for still happens.
    debugLog('DraftHandoff', 'Could not stash drafts before reloading', error);
  }
  reload();
}

/** Whether this page is reloading with everything unsent carried, so leaving it loses nothing. */
export function leavingWithEverything(): boolean {
  return pageReload.get()?.carriesAll ?? false;
}

const stashAsItGoes = (): void => {
  if (!stashForReload(browserSessionStorage())) debugLog('DraftHandoff', 'The page went without all that was unsent');
};

/** The app's one page reload. */
export function reloadPage(): void {
  sayPageReloads({ into: pageReload.get()?.into ?? 'same-page', carriesAll: stashForReload(browserSessionStorage()) });
  // The page runs on until the new one answers: what was sent or typed meanwhile is carried as it is then.
  window.addEventListener('pagehide', stashAsItGoes);
  window.location.reload();
}

/** The same, where a newer build is what the page will load. */
export function reloadIntoNewerBuild(): void {
  sayPageReloads({ into: 'newer-build', carriesAll: false });
  reloadPage();
}

/** At startup, before anything renders a composer. */
export function restoreHandedOffDrafts(storage: HandoffStorage | null): void {
  if (!storage) return;
  try {
    importDrafts(takeStashedDrafts(storage));
  } catch (error: unknown) {
    debugLog('DraftHandoff', 'Could not restore drafts after a reload', error);
  }
  for (const part of parts) takeBack(storage, part);
}
