/** checkPixels against the Rust crate's pixels-corpus.json, which its own tests read too: one rule, two readers. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPixels, type PixelsVerdict } from '../pixels-check';

type Row = readonly [number, number, number, number, number, number, number];
interface Corpus {
  readonly memory: number;
  readonly canvas: readonly [number, number];
  readonly cases: readonly { readonly name: string; readonly spent?: readonly [number, number]; readonly parts: readonly Row[]; readonly want: string | readonly [number, number] }[];
}

const CORPUS: Corpus = JSON.parse(readFileSync(resolve(__dirname, '../../../../../../citadel-internal-service/citadel-app-sdk-types/tests/pixels-corpus.json'), 'utf8')) as Corpus;

describe('the pixels corpus', () => {
  it.each(CORPUS.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const [parts, area] = c.spent ?? [0, 0];
    const verdict: PixelsVerdict = checkPixels(
      c.parts.map(([at, len, row_bytes, x, y, width, height]: Row) => ({ at, len, row_bytes, x, y, width, height })), CORPUS.memory,
      { width: CORPUS.canvas[0], height: CORPUS.canvas[1] }, { parts, area });
    const got: unknown = verdict.ok ? [verdict.spent.parts, verdict.spent.area] : Object.values(verdict.refused)[0];
    expect(got).toEqual(c.want);
  });

  it('control: the corpus was read', () => { expect(CORPUS.cases.length).toBeGreaterThan(20); });
});
