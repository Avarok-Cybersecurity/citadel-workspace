/**
 * Inter is used on a page load only if its first-screen faces were in hand before the first render.
 * CI's WebKit moved the landing 43 px when Inter came in during the load, font-display: optional
 * notwithstanding: an engine's handling of a late face cannot be relied on, so a late face is never
 * named at all (look-fonts.ts facesInTime, styles/type.css). The wait is a stand-in timer so each
 * order of events can be set up exactly; the code under test is the race and what it decides.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CELESTIAL_FACES, declareFaces, facesInTime, type FaceDescriptors } from '../look-fonts';

interface Gate { promise: Promise<void>; open(): void; fail(): void }
function gate(): Gate {
  let open: () => void = (): void => undefined;
  let fail: () => void = (): void => undefined;
  const promise: Promise<void> = new Promise<void>((resolve: () => void, reject: (e: Error) => void): void => { open = resolve; fail = (): void => reject(new Error('the face failed to load')); });
  return { promise, open, fail };
}

describe('whether Inter came in time', () => {
  it('is yes when every first-screen face loads before the wait is up', async () => {
    const faces: Gate[] = [gate(), gate()];
    const timer: Gate = gate();
    const asked: number[] = [];
    const decided: Promise<boolean> = facesInTime(faces.map((f: Gate): Promise<void> => f.promise), 300, (ms: number): Promise<void> => { asked.push(ms); return timer.promise; });
    faces.forEach((f: Gate): void => f.open());
    expect(await decided).toBe(true);
    expect(asked).toEqual([300]);
  });

  it('is no when the wait is up first, even if the faces arrive just after', async () => {
    const face: Gate = gate();
    const timer: Gate = gate();
    const decided: Promise<boolean> = facesInTime([face.promise], 300, (): Promise<void> => timer.promise);
    timer.open();
    expect(await decided).toBe(false);
    face.open();
    expect(await decided).toBe(false);
  });

  it('is no when a face fails to load', async () => {
    const face: Gate = gate();
    const decided: Promise<boolean> = facesInTime([face.promise], 300, (): Promise<void> => new Promise<void>((): void => undefined));
    face.fail();
    expect(await decided).toBe(false);
  });

  it('is asked of the first screen\'s faces, each loaded once', () => {
    const loads: string[] = [];
    const declared: { firstScreen: readonly Promise<unknown>[] } = declareFaces(CELESTIAL_FACES, (family: string, _source: string, d: FaceDescriptors): { load(): Promise<void> } => ({ load: (): Promise<void> => { loads.push(`${family} ${d.weight}`); return Promise.resolve(); } }), { add: (): void => undefined });
    expect(declared.firstScreen).toHaveLength(4);
    expect(loads).toEqual(['Inter 400', 'Inter 500', 'Inter 600', 'Inter 700 900']);
  });

  it('names Inter only once the page says it came in time', () => {
    const css: string = readFileSync(join(process.cwd(), 'src/styles/type.css'), 'utf8');
    const inter: RegExpMatchArray[] = [...css.matchAll(/([^{}]+)\{[^}]*\bInter\b[^}]*\}/g)];
    expect(inter.length).toBeGreaterThan(0);
    for (const rule of inter) expect(rule[1]).toContain("[data-typeface='celestial']");
  });
});
