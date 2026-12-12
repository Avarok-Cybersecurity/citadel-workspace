/**
 * Celestial glass's faces are declared from script (look-fonts.ts), from this origin, never swapped in late.
 * The constructor and the set are stand-ins because jsdom has no FontFace: the code under test is
 * the list and what is passed for each entry, which is all of declareFaces.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CELESTIAL_FACES, declareFaces, type FaceDescriptors } from '../look-fonts';

interface Declared { family: string; source: string; descriptors: FaceDescriptors; loads: number; load(): Promise<void> }

describe("Celestial glass's typefaces", () => {
  const added: Declared[] = [];
  declareFaces(CELESTIAL_FACES, (family: string, source: string, descriptors: FaceDescriptors): Declared => ({ family, source, descriptors, loads: 0, load(): Promise<void> { this.loads += 1; return Promise.resolve(); } }), { add: (f: Declared): void => { added.push(f); } });

  it('declares Inter at 400, 500, 600 and 700, and JetBrains Mono, each once', () => {
    expect(added.map((f: Declared): string => `${f.family} ${f.descriptors.weight}`)).toEqual(['Inter 400', 'Inter 500', 'Inter 600', 'Inter 700 900', 'JetBrains Mono 400', 'JetBrains Mono 500 700']);
  });

  // swap moved the landing's heading 43 px when a late Inter arrived (check-first-paint, fonts 1.5 s late).
  it('loads every face from this origin, and never swaps one in under text already drawn', () => {
    for (const f of added) {
      expect(f.source).toMatch(/^url\('\/fonts\/celestial\/[\w-]+\.woff2'\) format\('woff2'\)$/);
      expect(f.descriptors.display).toBe('optional');
    }
  });

  // Inter is about 6% wider than the system text every layout here was measured in ("Alejandro Torres" at
  // 16px: 125px against 118px), so it is drawn at the system face's width; JetBrains Mono already matches.
  it('draws Inter at the advance width of the system face, and the mono face as it is', () => {
    expect(added.map((f: Declared): string => `${f.family} ${f.descriptors.sizeAdjust}`)).toEqual(['Inter 94%', 'Inter 94%', 'Inter 94%', 'Inter 94%', 'JetBrains Mono 100%', 'JetBrains Mono 100%']);
  });

  // A declared face is fetched only when text first needs it, so the first screen would be laid out in the
  // fallback and move when Inter arrived (check-first-paint: "Sign in" shifted 4px in WebKit).
  it('loads the first screen\'s faces at once, and the mono face only when text asks for it', () => {
    expect(added.map((f: Declared): string => `${f.family} ${f.descriptors.weight} ${f.loads}`)).toEqual(['Inter 400 1', 'Inter 500 1', 'Inter 600 1', 'Inter 700 900 1', 'JetBrains Mono 400 0', 'JetBrains Mono 500 700 0']);
  });

  it('every file it names ships, with its licence', () => {
    for (const spec of CELESTIAL_FACES) expect(readFileSync(join(process.cwd(), 'public/fonts/celestial', spec.file)).byteLength).toBeGreaterThan(10_000);
    expect(readFileSync(join(process.cwd(), 'public/fonts/celestial/Inter-OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE');
    expect(readFileSync(join(process.cwd(), 'public/fonts/celestial/JetBrainsMono-OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  });

  it('is not declared in a stylesheet, where WebKit would hold the first paint for the bundle', () => {
    expect(readFileSync(join(process.cwd(), 'src/styles/type.css'), 'utf8')).not.toContain('@font-face');
  });
});
