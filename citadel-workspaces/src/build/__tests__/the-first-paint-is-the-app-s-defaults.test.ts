// @vitest-environment jsdom
/**
 * index.html is built with the app's first-paint defaults on its <html> tag (first-paint-html.ts):
 * the colour mode the theme provider starts in and the root font size the appearance settings
 * start at, read from the one module both take them from. The page then paints dark, at the app's
 * type size, before the bundle runs. The browser check (scripts/check-first-paint.mjs) measures it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Plugin } from 'vite';
import { defaultThemeColor, firstPaintHtml, firstPaintLook, withFirstPaintDefaults } from '../first-paint-html';
import { fromCssValue, toHex } from '@/lib/theme/hsl';
import type { HslColor } from '@/lib/theme/theme-types';
import { bootLook } from '@/lib/theme/material/boot-look';
import { DEFAULT_COLOR_MODE, DEFAULT_ROOT_FONT_PX } from '@/lib/first-paint-defaults';
import { defaultAppearanceSettings } from '@/lib/appearance-settings';
import type { LookSnapshot } from '@/lib/theme/material/look-snapshot';

describe("the first paint is the app's defaults", () => {
  it("writes the default mode and root font size onto index.html's <html>", () => {
    const html: string = withFirstPaintDefaults(readFileSync(join(process.cwd(), 'index.html'), 'utf8'));
    expect(html).toContain(`<html lang="en" class="${DEFAULT_COLOR_MODE}" data-material="glass" data-glass="celestial" style="font-size: ${DEFAULT_ROOT_FONT_PX}px; `);
    expect(DEFAULT_COLOR_MODE).toBe('dark');
  });

  it('paints the default look, exactly as boot paints it on a device that remembers nothing', () => {
    const el: HTMLElement = document.createElement('div');
    const memory: { getItem: () => null; setItem: () => void; removeItem: () => void; } = { getItem: (): null => null, setItem: (): void => undefined, removeItem: (): void => undefined };
    const painted: LookSnapshot = bootLook(memory, false, el);
    const { attributes, declarations } = firstPaintLook();
    expect(attributes).toBe(`data-material="${painted.material}" data-glass="${painted.glass}"`);
    const written: Record<string, string> = Object.fromEntries(declarations.split('; ').map((d: string): [string, string] => [d.slice(0, d.indexOf(':')), d.slice(d.indexOf(':') + 2)]));
    expect(Object.keys(written).sort()).toEqual(Object.keys(painted.vars).sort());
    for (const [name, value] of Object.entries(painted.vars)) expect(written[name], name).toBe(value.replace(/"/g, "'"));
    expect(declarations).not.toContain('"');
  });

  it("preloads the default look's four text faces from this origin, and nothing from a font host", () => {
    const html: string = withFirstPaintDefaults(readFileSync(join(process.cwd(), 'index.html'), 'utf8'));
    const preloads: string[] = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin \/>/g)].map((m: RegExpMatchArray): string => m[1]);
    expect(preloads).toEqual(['Regular', 'Medium', 'SemiBold', 'Bold'].map((w: string): string => `/fonts/celestial/Inter-${w}.woff2`));
    for (const file of preloads) expect(existsSync(join(process.cwd(), 'public', file)), file).toBe(true);
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it('is applied to index.html before the other build steps read it', () => {
    const plugin: Plugin = firstPaintHtml();
    expect(plugin.transformIndexHtml).toEqual({ order: 'pre', handler: withFirstPaintDefaults });
  });

  it('is the font size the appearance settings start at', () => {
    expect(defaultAppearanceSettings.fontSize).toBe(DEFAULT_ROOT_FONT_PX);
  });

  it('refuses an index.html whose <html> tag it does not recognise, rather than painting without the defaults', () => {
    expect(() => withFirstPaintDefaults('<!DOCTYPE html><html lang="de"><body></body></html>')).toThrow(/first-paint defaults/);
  });

  // The manifest said #101014 and so did index.html, then ThemeColorSync set the page's to the default
  // look's chrome (#050506): the install card, the splash and the window's bar disagreed with the page.
  it("names one theme colour, the one ThemeColorSync sets for the default look, in the page and the manifest", () => {
    const el: HTMLElement = document.createElement('div');
    const memory: { getItem: () => null; setItem: () => void; removeItem: () => void; } = { getItem: (): null => null, setItem: (): void => undefined, removeItem: (): void => undefined };
    const painted: LookSnapshot = bootLook(memory, false, el);
    const chrome: HslColor | null = fromCssValue(painted.vars['--m-chrome-color'] ?? painted.vars['--background']);
    expect(chrome).not.toBeNull();
    expect(defaultThemeColor()).toBe(toHex(chrome as HslColor));
    const html: string = withFirstPaintDefaults(readFileSync(join(process.cwd(), 'index.html'), 'utf8'));
    expect([...html.matchAll(/<meta name="theme-color" content="([^"]*)"/g)].map((m: RegExpMatchArray): string => m[1])).toEqual([defaultThemeColor()]);
    const config: string = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(config).toMatch(/background_color: defaultThemeColor\(\)/);
    expect(config).toMatch(/theme_color: defaultThemeColor\(\)/);
  });
});
