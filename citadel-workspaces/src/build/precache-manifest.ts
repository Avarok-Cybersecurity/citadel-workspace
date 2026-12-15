/**
 * precache-manifest.json: the precache's entries with their sizes, beside version.json in dist/.
 * The service worker's progress script (public/precache-progress-sw.js) reads it at install to sum
 * the bytes this device lacks, which are the only ones Workbox downloads: the banner's Download
 * total is that sum, never the whole build. Written by vite.config.ts's last manifest transform,
 * which is where Workbox hands over each entry's final URL, revision and size.
 */
export const PRECACHE_MANIFEST_FILE: string = 'precache-manifest.json';

export interface SizedEntry {
  readonly url: string;
  readonly revision: string | null;
  readonly size: number;
}

export function precacheManifest(entries: ReadonlyArray<{ url: string; revision?: string | null; size?: number }>): string {
  const sized: SizedEntry[] = entries.map((entry) => {
    if (typeof entry.size !== 'number' || !Number.isSafeInteger(entry.size) || entry.size < 0) {
      throw new Error(`${PRECACHE_MANIFEST_FILE}: the precache entry ${entry.url} has no size`);
    }
    return { url: entry.url, revision: entry.revision ?? null, size: entry.size };
  });
  return JSON.stringify(sized);
}
