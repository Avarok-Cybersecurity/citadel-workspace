/**
 * Writes the app's first-paint defaults (lib/first-paint-defaults.ts) onto index.html's <html>, so
 * the page paints in them before the bundle runs. Not an inline script: the CSP allows none
 * (script-src has no 'unsafe-inline'), which is also why next-themes' own pre-paint script never ran.
 * A member whose saved theme or font size differs sees one swap, when the app applies it.
 *
 * The look is among those defaults: the default palette in the default mode with the default
 * material (textured glass, Mist), derived here by the same rules the app applies at boot
 * (lib/theme/material/boot-look.ts), so someone who never chose a theme sees no swap at all.
 */
import type { Plugin } from 'vite';
import { DEFAULT_COLOR_MODE, DEFAULT_ROOT_FONT_PX } from '../lib/first-paint-defaults';
import { defaultTheme } from '../lib/theme/presets';
import { snapshotsOf } from '../lib/theme/material/apply-material';
import type { LookSnapshot } from '../lib/theme/material/look-snapshot';
import { DEFAULT_APPEARANCE } from '../lib/theme/material/material-types';
import { CELESTIAL_FACES, FONT_DIR, type FaceSpec } from '../lib/theme/material/look-fonts';
import { FIRST_PAINT_MARK_PLACE, firstPaintMark } from './first-paint-mark';
import { fromCssValue, toHex } from '../lib/theme/hsl';
import type { HslColor } from '../lib/theme/theme-types';

const HTML_TAG: RegExp = /<html lang="en">/;
const HEAD_END: string = '</head>';
/** Written where a page has one (index.html; the OAuth consent pop-up has none). The test beside this pins index.html's. */
const THEME_COLOR_META: RegExp = /<meta name="theme-color" content="[^"]*" \/>/;
/** Vite's name for the plugin (a build step, not a page event). */
const PLUGIN_NAME: string = 'first-paint-defaults';

/** `html` with the defaults on its <html> tag; throws if the tag is not the one index.html opens with. */
/** The default look as the attributes and inline declarations boot would leave on <html>. */
export function firstPaintLook(): { attributes: string; declarations: string } {
  const snapshot: LookSnapshot = snapshotsOf(defaultTheme(), DEFAULT_APPEARANCE)[DEFAULT_COLOR_MODE];
  const declarations: string = Object.entries(snapshot.vars).map(([name, value]: [string, string]): string => `${name}: ${value.replace(/"/g, "'")}`).join('; ');
  const glass: string = snapshot.glass === null ? '' : ` data-glass="${snapshot.glass}"`;
  return { attributes: `data-material="${snapshot.material}"${glass}`, declarations };
}

/**
 * The default look's theme colour: what ThemeColorSync (lib/theme/theme-color-meta.ts) sets
 * `<meta name="theme-color">` to, its chrome colour or else its background. The meta in index.html
 * and the manifest's theme and background colours are this, so the install card, the splash, the
 * window's bar and the page agree.
 */
export function defaultThemeColor(): string {
  const vars: Record<string, string> = snapshotsOf(defaultTheme(), DEFAULT_APPEARANCE)[DEFAULT_COLOR_MODE].vars;
  const color: HslColor | null = fromCssValue(vars['--m-chrome-color'] ?? vars['--background'] ?? '');
  if (color === null) throw new Error('The default look names no chrome or background colour to be the theme colour');
  return toHex(color);
}

/**
 * The text faces the default look sets, fetched alongside the stylesheet so that the first text
 * usually paints in them (lib/theme/material/look-fonts.ts declares them once the bundle runs).
 * The monospace faces are left to load when a fingerprint first shows.
 */
export function fontPreloads(): string {
  return CELESTIAL_FACES.filter((f: FaceSpec): boolean => f.firstScreen)
    .map((f: FaceSpec): string => `    <link rel="preload" href="${FONT_DIR}${f.file}" as="font" type="font/woff2" crossorigin />`)
    .join('\n');
}

export function withFirstPaintDefaults(html: string): string {
  if (!HTML_TAG.test(html)) throw new Error('index.html does not open with <html lang="en">, so the first-paint defaults have nowhere to go');
  if (!html.includes(HEAD_END)) throw new Error('index.html has no </head>, so the font preloads have nowhere to go');
  const look: { attributes: string; declarations: string; } = firstPaintLook();
  return html
    .replace(HTML_TAG, `<html lang="en" class="${DEFAULT_COLOR_MODE}" ${look.attributes} style="font-size: ${DEFAULT_ROOT_FONT_PX}px; ${look.declarations}">`)
    .replace(THEME_COLOR_META, `<meta name="theme-color" content="${defaultThemeColor()}" />`)
    .replace(FIRST_PAINT_MARK_PLACE, firstPaintMark())
    .replace(HEAD_END, `${fontPreloads()}\n  ${HEAD_END}`);
}

export function firstPaintHtml(): Plugin {
  return { name: PLUGIN_NAME, transformIndexHtml: { order: 'pre', handler: withFirstPaintDefaults } };
}
