/**
 * File-type badges: one tone per family, from one table, each carrying white
 * 10px bold text -- which is small text, so AA asks 4.5:1. The ratio is computed
 * from the tone's own HSL value, so a lighter tone fails here, not in a review.
 */
import { describe, it, expect } from 'vitest';
import { fileBadge } from '../vfs-content-helpers';
import { FILE_FAMILY_COLOURS, fileKind } from '@/lib/file-icons/file-families';

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12;
  const a: number = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrastWithWhite(colour: string): number {
  const m: RegExpMatchArray | null = colour.match(/^hsl\((\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%\)$/);
  if (!m) throw new Error(`not an hsl colour: ${colour}`);
  const l: number = luminance(hslToRgb(Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100));
  return 1.05 / (l + 0.05);
}

describe('file badges', () => {
  it.each(Object.entries(FILE_FAMILY_COLOURS))('%s carries white text at 4.5:1 or better', (_family: string, colour: string) => {
    expect(contrastWithWhite(colour)).toBeGreaterThanOrEqual(4.5);
  });

  it('labels a file by its extension and tones it by its family', () => {
    expect(fileBadge('Q3-Report.PDF')).toEqual({ label: 'PDF', colour: FILE_FAMILY_COLOURS.pdf });
    expect(fileBadge('photo.jpeg')).toEqual({ label: 'JPEG', colour: FILE_FAMILY_COLOURS.image });
    expect(fileBadge('plan.dwg').colour).toBe(FILE_FAMILY_COLOURS.cad);
    expect(fileBadge('deck.pptx').colour).toBe(FILE_FAMILY_COLOURS.slides);
    expect(fileBadge('payroll.csv').colour).toBe(FILE_FAMILY_COLOURS.sheet);
    expect(fileBadge('contract.docx').colour).toBe(FILE_FAMILY_COLOURS.document);
    expect(fileBadge('notes.md').colour).toBe(FILE_FAMILY_COLOURS.text);
    expect(fileBadge('backup.zip').colour).toBe(FILE_FAMILY_COLOURS.archive);
  });

  it('gives a file with no extension a plain badge rather than its whole name', () => {
    expect(fileBadge('Makefile')).toEqual({ label: 'FILE', colour: FILE_FAMILY_COLOURS.other });
  });

  it('keeps a long extension to a badge-sized label', () => {
    expect(fileBadge('model.safetensors').label).toBe('SAFE');
  });

  it('says what kind of file it is', () => {
    expect(fileKind('plan.dwg')).toBe('AutoCAD drawing');
    expect(fileKind('contract.docx')).toBe('Word document');
    expect(fileKind('thing.xyz')).toBe('XYZ file');
    expect(fileKind('Makefile')).toBe('File');
  });
});
