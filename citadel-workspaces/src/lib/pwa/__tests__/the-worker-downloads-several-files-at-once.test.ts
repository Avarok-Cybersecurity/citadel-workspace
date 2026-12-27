// @vitest-environment node
/**
 * The new worker downloads the files this device lacks several at a time, ahead of Workbox, which
 * asks for one and waits: hundreds of small files were as many round trips in a row. Everything else
 * is as Workbox alone would have it: its own requests, its order, each byte counted once, and one
 * file that fails fails the install. The real script, in a stand-in scope (precache-worker.ts).
 */
import { describe, expect, it } from 'vitest';
import { precacheWorker, settled, type Asked, type Entry, type PrecacheWorker } from './precache-worker';

const MB: number = 1024 * 1024;
const files = (n: number, size: number = 1_000): Entry[] =>
  Array.from({ length: n }, (_: unknown, i: number): Entry => ({ url: `assets/${i}.js`, revision: i % 2 === 0 ? null : `r${i}`, size }));
const urls = (of: readonly Entry[]): string[] => of.map((e: Entry): string => e.url);

/** Answers whatever is on the network until the install ends; resolves to the most seen at once. */
async function serve(w: PrecacheWorker, installed: Promise<unknown>): Promise<number> {
  let most: number = 0;
  let done: boolean = false;
  void installed.catch((): undefined => undefined).then((): void => { done = true; });
  await settled();
  while (!done) {
    most = Math.max(most, w.open().length);
    for (const a of w.open()) a.answer(200);
    await settled();
  }
  return most;
}

describe('the precache download', () => {
  it('runs eight at a time, and stores every file once, whole, in Workbox’s order', async () => {
    const all: Entry[] = files(40);
    const w: PrecacheWorker = precacheWorker(all, []);
    const installed: Promise<void> = w.install();
    expect(await serve(w, installed)).toBe(8);
    await installed;
    expect(w.stored).toEqual(all.map((e: Entry): [string, number] => [e.url, e.size]));
    expect(w.asked.map((a: Asked): string => a.url).sort()).toEqual(urls(all).sort());
  });

  it('makes the requests Workbox would: its cache mode and credentials', async () => {
    const all: Entry[] = files(12);
    const w: PrecacheWorker = precacheWorker(all, []);
    await serve(w, w.install());
    for (const a of w.asked) {
      const entry: Entry | undefined = all.find((e: Entry): boolean => e.url === a.url);
      expect([a.cache, a.credentials, a.integrity]).toEqual([entry?.revision === null ? 'default' : 'reload', 'same-origin', '']);
    }
  });

  it('fetches only what this device lacks', async () => {
    const all: Entry[] = files(20);
    const w: PrecacheWorker = precacheWorker(all, all.slice(0, 15));
    await serve(w, w.install());
    expect(w.asked.map((a: Asked): string => a.url)).toEqual(urls(all.slice(15)));
  });

  it('counts each byte once, up to exactly the total', async () => {
    const all: Entry[] = files(30, 5_000);
    const w: PrecacheWorker = precacheWorker(all, all.slice(0, 10));
    await serve(w, w.install());
    const counts: number[] = w.posted.map((m: { received: number }): number => m.received);
    expect(counts).toEqual([...counts].sort((a: number, b: number): number => a - b));
    expect(w.posted.at(-1)).toMatchObject({ received: 100_000, total: 100_000 });
  });

  it('holds no more than 8 MB for Workbox, whatever the files weigh', async () => {
    const w: PrecacheWorker = precacheWorker(files(9, 3 * MB), []);
    const installed: Promise<void> = w.install();
    // The one Workbox waits for, and two ahead of it: a third would be 9 MB.
    expect(await serve(w, installed)).toBe(3);
    await installed;
    const huge: PrecacheWorker = precacheWorker(files(4, 9 * MB), []);
    expect(await serve(huge, huge.install()), 'one alone too big still goes').toBe(2);
  });

  it.each([['refused', (a: Asked): void => a.answer(500)], ['lost', (a: Asked): void => a.fail()]])(
    'one file %s fails the install, after the files before it are stored, and nothing more is asked for', async (_: string, break_: (a: Asked) => void) => {
      const w: PrecacheWorker = precacheWorker(files(40), []);
      const installed: Promise<void> = w.install();
      await settled();
      const bad: Asked | undefined = w.open().find((a: Asked): boolean => a.url === 'assets/5.js');
      if (bad === undefined) throw new Error('file 5 was not fetched ahead');
      break_(bad);
      await settled();
      const askedByThen: number = w.asked.length;
      await Promise.all([expect(installed).rejects.toThrow(), serve(w, installed)]);
      expect(w.stored.map(([url]: [string, number]): string => url)).toEqual(urls(files(5)));
      expect(w.asked).toHaveLength(askedByThen);
    });

  it('at one at a time, is Workbox alone: the next file is asked for once this one is stored', async () => {
    const all: Entry[] = files(6);
    const w: PrecacheWorker = precacheWorker(all, [], 1);
    const installed: Promise<void> = w.install();
    expect(await serve(w, installed)).toBe(1);
    await installed;
    expect(w.asked.map((a: Asked): string => a.url)).toEqual(urls(all));
    expect(w.posted.at(-1)).toMatchObject({ received: 6_000, total: 6_000 });
  });
});
