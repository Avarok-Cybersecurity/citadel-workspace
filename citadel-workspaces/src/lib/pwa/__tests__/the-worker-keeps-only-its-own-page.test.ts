// @vitest-environment node
/**
 * While a deploy is half way out, the new worker can be answered with the old build's page. Stored,
 * it is kept under the new build's revision, so nothing fetches it again: the browser opens the old
 * build until the deploy after. Such a page fails the install, and the next one asks again. The real
 * script, in a stand-in scope (precache-worker.ts).
 */
import { describe, expect, it } from 'vitest';
import { precacheWorker, settled, SHELL_ENTRY, type Asked, type Entry, type PrecacheWorker } from './precache-worker';

const shell = (entry: string): string => `<!doctype html><script type="module" src="${entry}"></script>`;
const ALL: Entry[] = [{ url: 'favicon.svg', revision: 'r1', size: 10 }, { url: '/', revision: 'r2', size: 80 }, { url: 'assets/a-1.js', revision: null, size: 10 }];

async function install(page: string, atOnce?: number): Promise<{ w: PrecacheWorker; outcome: 'installed' | 'discarded' }> {
  const w: PrecacheWorker = precacheWorker(ALL, [], atOnce);
  let outcome: 'installed' | 'discarded' | null = null;
  w.install().then((): void => { outcome = 'installed'; }, (): void => { outcome = 'discarded'; });
  for (let turn: number = 0; outcome === null && turn < 50; turn += 1) {
    await settled();
    w.open().forEach((a: Asked): void => (a.url === '/' ? a.answer(200, page) : a.answer(200)));
  }
  if (outcome === null) throw new Error('the install never ended');
  return { w, outcome };
}

describe.each([['fetched ahead', undefined], ['asked for by Workbox', 1]])('the page, %s', (_: string, atOnce: number | undefined) => {
  it('of this build is stored whole', async () => {
    const { w, outcome } = await install(shell(SHELL_ENTRY), atOnce);
    expect(outcome).toBe('installed');
    expect(w.stored).toContainEqual(['/', shell(SHELL_ENTRY).length]);
  });

  it('of another build is not stored, and the worker is discarded', async () => {
    const { w, outcome } = await install(shell('/assets/index-old.js'), atOnce);
    expect(outcome).toBe('discarded');
    expect(w.stored.map(([url]: [string, number]): string => url)).not.toContain('/');
  });
});
