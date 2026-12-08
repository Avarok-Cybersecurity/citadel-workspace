/**
 * index.html is built with the app's first-paint defaults on its <html> tag (first-paint-html.ts):
 * the colour mode the theme provider starts in and the root font size the appearance settings
 * start at, read from the one module both take them from. The page then paints dark, at the app's
 * type size, before the bundle runs. The browser check (scripts/check-first-paint.mjs) measures it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Plugin } from 'vite';
import { firstPaintHtml, withFirstPaintDefaults } from '../first-paint-html';
import { DEFAULT_COLOR_MODE, DEFAULT_ROOT_FONT_PX } from '@/lib/first-paint-defaults';
import { defaultAppearanceSettings } from '@/lib/appearance-settings';

describe("the first paint is the app's defaults", () => {
  it("writes the default mode and root font size onto index.html's <html>", () => {
    const html: string = withFirstPaintDefaults(readFileSync(join(process.cwd(), 'index.html'), 'utf8'));
    expect(html).toContain(`<html lang="en" class="${DEFAULT_COLOR_MODE}" style="font-size: ${DEFAULT_ROOT_FONT_PX}px">`);
    expect(DEFAULT_COLOR_MODE).toBe('dark');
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
});
