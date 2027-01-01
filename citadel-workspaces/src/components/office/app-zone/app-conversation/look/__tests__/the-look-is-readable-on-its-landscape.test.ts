/**
 * Every text colour of the "landscape" skin against the worst it can stand on: a card at its
 * thinnest, over each colour of the landscape behind it, light and dark; and with the system's
 * "reduce transparency", the solid surface. 4.5:1 at least. Read from the stylesheet itself.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type Rgba = readonly [number, number, number, number];
const CSS: string = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'look-tokens.css'), 'utf8');
const AA: number = 4.5;

function block(selector: string): string {
  const at: number = CSS.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no ${selector} block`);
  return CSS.slice(at, CSS.indexOf('\n}', at));
}

function tokens(css: string): Map<string, string> {
  return new Map([...css.matchAll(/--al-([a-z0-9-]+):\s*([^;]+);/g)].map((m: RegExpMatchArray): [string, string] => [m[1], m[2].trim()]));
}

function colour(value: string): Rgba {
  const hex: RegExpMatchArray | null = value.match(/^#([0-9a-f]{6})$/i);
  if (hex !== null) return [parseInt(hex[1].slice(0, 2), 16), parseInt(hex[1].slice(2, 4), 16), parseInt(hex[1].slice(4, 6), 16), 1];
  const rgb: RegExpMatchArray | null = value.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/);
  if (rgb === null) throw new Error(`not a colour: ${value}`);
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
}

const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i: number): number => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as unknown as Rgba;
const channel = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgba): number => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo]: number[] = [luminance(a), luminance(b)].sort((x: number, y: number): number => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const LIGHT: Map<string, string> = tokens(block('.app-look'));
const DARK: Map<string, string> = new Map([...LIGHT, ...tokens(block('.dark .app-look'))]);
const BEHIND: readonly string[] = ['sky-1', 'sky-2', 'sky-3', 'r1', 'r2', 'r3', 'r4', 'r5'];
const INKS: readonly string[] = ['ink', 'body', 'muted', 'primary-ink', 'ok', 'warn', 'danger'];

/** The lowest contrast of each ink, with where it was found. */
function worst(theme: Map<string, string>, surface: (behind: Rgba) => Rgba): [number, string] {
  const of = (name: string): Rgba => {
    const value: string | undefined = theme.get(name);
    if (value === undefined) throw new Error(`no --al-${name}`);
    return colour(value);
  };
  let low: [number, string] = [99, ''];
  for (const behind of BEHIND) {
    const card: Rgba = surface(of(behind));
    for (const under of [card, over(of('inset'), card), over(of('inset-strong'), card)]) {
      for (const ink of INKS) {
        const c: number = contrast(of(ink), under);
        if (c < low[0]) low = [c, `${ink} over ${behind}`];
      }
    }
  }
  return low;
}

describe.each([['light', LIGHT], ['dark', DARK]] as const)('the landscape skin, %s', (_name: string, theme: Map<string, string>) => {
  const of = (name: string): Rgba => colour(theme.get(name) ?? '');

  it('reads at 4.5:1 or better on a card at its thinnest, over every colour of the landscape', () => {
    const [low, where] = worst(theme, (behind: Rgba): Rgba => over(of('glass-low'), behind));
    expect(low, where).toBeGreaterThanOrEqual(AA);
  });

  it('reads on solid surfaces, as shown when the system asks for less transparency', () => {
    expect(worst(theme, (): Rgba => of('solid'))[0]).toBeGreaterThanOrEqual(AA);
    for (const ink of ['ink', 'body', 'muted']) expect(contrast(of(ink), of('solid-2')), ink).toBeGreaterThanOrEqual(AA);
  });

  it('reads the title and the line under it on the sky, and white on the main action', () => {
    for (const sky of ['sky-1', 'sky-2', 'sky-3', 'r1']) for (const ink of ['ink', 'body']) expect(contrast(of(ink), of(sky)), `${ink} on ${sky}`).toBeGreaterThanOrEqual(AA);
    expect(contrast(of('on-primary'), of('primary'))).toBeGreaterThanOrEqual(AA);
  });

  it('has a field edge a person can see: 3:1 against the field', () => {
    expect(contrast(of('field-line'), of('solid'))).toBeGreaterThanOrEqual(3);
  });
});
