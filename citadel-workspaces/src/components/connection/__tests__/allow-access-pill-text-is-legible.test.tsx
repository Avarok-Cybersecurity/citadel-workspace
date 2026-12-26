/**
 * The "Allow access" pill's secondary line ("Chrome will ask next") is legible on the pill.
 *
 * Found live on work.avarok.net (2026-12-25 audit): axe `color-contrast`, serious, on every page that
 * shows the pill in the dark theme -- white text at 80% opacity on `--primary` measured 4.24:1, under
 * WCAG 1.4.3's 4.5:1 for 13px text. The pill renders its own classes; jsdom applies no stylesheet,
 * so the colour is computed here from the same tokens the browser uses (index.css) and the opacity
 * the rendered element carries, in both themes.
 *
 * Nothing mocked: the pill renders as shipped.
 */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowAccessPill } from '../AllowAccessPill';
import { ALLOW_ACCESS_COPY } from '../allow-access-copy';

type Rgb = readonly [number, number, number];

const css: string = readFileSync(join(process.cwd(), 'src', 'index.css'), 'utf8');

/** Every `--name: H S% L%` in source order: [light, dark]. */
function token(name: string): Rgb[] {
  const re: RegExp = new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`, 'g');
  return [...css.matchAll(re)].map((m) => hslToRgb(Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100));
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const k = (n: number): number => (n + h / 30) % 12;
  const a: number = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function luminance([r, g, b]: Rgb): number {
  const c = (v: number): number => { const x: number = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x: number, y: number) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` over `bg`, as the browser composites it. */
function over(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return [0, 1, 2].map((i: number) => fg[i] * alpha + bg[i] * (1 - alpha)) as unknown as Rgb;
}

/** The opacity an element's Tailwind classes give it (1 when none). */
function opacityOf(el: Element): number {
  const m: RegExpMatchArray | null = el.className.match(/(?:^|\s)opacity-(\d+)(?:\s|$)/);
  return m === null ? 1 : Number(m[1]) / 100;
}

describe('the Allow access pill', () => {
  it('draws its secondary line at 4.5:1 or better on the pill, in both themes', () => {
    const { getByText } = render(<AllowAccessPill view="idle" putAway={null} />);
    const line: HTMLElement = getByText(ALLOW_ACCESS_COPY.nextShort);
    const alpha: number = opacityOf(line);
    const primary: Rgb[] = token('primary');
    const onPrimary: Rgb[] = token('primary-foreground');
    expect(primary.length, 'index.css must declare --primary for both themes').toBeGreaterThanOrEqual(2);
    for (const theme of [0, 1]) {
      const ratio: number = contrast(over(onPrimary[theme], primary[theme], alpha), primary[theme]);
      expect(ratio, `${theme === 0 ? 'light' : 'dark'} theme, opacity ${alpha}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
