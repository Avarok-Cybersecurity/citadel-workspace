/**
 * There is one loader for big loads (Conduit) and one for short tasks (Trace), and nothing else
 * that turns: a spinner drawn by hand would be a third, in its own size, colour and motion.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRST_PAINT_MARK_PLACE, firstPaintMark } from '@/build/first-paint-mark';
import { withFirstPaintDefaults } from '@/build/first-paint-html';

const SRC: string = join(process.cwd(), 'src');
const sources: string[] = (readdirSync(SRC, { recursive: true }) as string[]).filter((f: string): boolean => /\.(tsx?|css)$/.test(f) && !f.includes('__tests__'));

describe('loaders', () => {
  it('are the two shared ones, and no spinner besides', () => {
    expect(sources.length).toBeGreaterThan(1000);
    expect(sources.filter((f: string): boolean => /animate-spin|rotate\((360deg|1turn)\)|\bLoader2\b|\bLoaderCircle\b/.test(readFileSync(join(SRC, f), 'utf8')))).toEqual([]);
  });

  it('start in index.html: Conduit\'s own mark, under 3 KB, with no script and no text', () => {
    const mark: string = firstPaintMark();
    expect(new TextEncoder().encode(mark).length).toBeLessThan(3072);
    expect(mark).not.toMatch(/<script|\son\w+=/);
    expect(mark.replace(/<[^>]*>/g, '')).toBe('');
    const page: string = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    expect(page.split(FIRST_PAINT_MARK_PLACE)).toHaveLength(2);
    expect(withFirstPaintDefaults(page)).toContain(mark);
  });
});
