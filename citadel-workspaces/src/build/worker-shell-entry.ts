/**
 * Writes the build's entry chunk into sw.js, in front of the generated worker. The worker's download
 * script (public/precache-progress-sw.js) stores a page only if it names that chunk: while a deploy
 * is half way out, a new worker can be answered with the old build's page. In sw.js itself, since a
 * file of its own could come from the other build too.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const PLUGIN_NAME: string = 'citadel-worker-shell-entry';
const MODULE_SCRIPT: RegExp = /<script[^>]*type="module"[^>]*src="([^"]+)"/g;

export function withShellEntry(worker: string, html: string): string {
  const entries: string[] = [...html.matchAll(MODULE_SCRIPT)].map((m: RegExpMatchArray): string => m[1]);
  if (entries.length !== 1) throw new Error(`sw.js: index.html names ${entries.length} entry chunks, not one`);
  return `self.__CITADEL_SHELL_ENTRY__=${JSON.stringify(entries[0])};${worker}`;
}

/** After the PWA plugin, which writes sw.js once the bundle is closed. */
export function workerShellEntryPlugin(dist: string): Plugin & { closeBundle: { handler: () => void } } {
  return {
    name: PLUGIN_NAME,
    apply: 'build',
    enforce: 'post',
    closeBundle: {
      sequential: true,
      order: 'post',
      handler(): void {
        const worker: string = path.join(dist, 'sw.js');
        writeFileSync(worker, withShellEntry(readFileSync(worker, 'utf8'), readFileSync(path.join(dist, 'index.html'), 'utf8')));
      },
    },
  };
}
