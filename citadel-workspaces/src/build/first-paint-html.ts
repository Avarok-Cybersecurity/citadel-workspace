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
import { paletteToCssVars } from '../lib/theme/apply-theme';
import { toCssValue } from '../lib/theme/hsl';
import { defaultTheme } from '../lib/theme/presets';
import { CHROME_COLOR_VAR } from '../lib/theme/material/apply-material';
import { deriveLook, type DerivedLook } from '../lib/theme/material/derive-material';
import { groundBase, materialCssVars } from '../lib/theme/material/material-css';
import { DEFAULT_APPEARANCE } from '../lib/theme/material/material-types';

const HTML_TAG: RegExp = /<html lang="en">/;
/** Vite's name for the plugin (a build step, not a page event). */
const PLUGIN_NAME: string = 'first-paint-defaults';

/** `html` with the defaults on its <html> tag; throws if the tag is not the one index.html opens with. */
/** The default look as the attributes and inline declarations applyThemeLook would leave on <html>. */
export function firstPaintLook(): { attributes: string; declarations: string } {
  const palette = DEFAULT_COLOR_MODE === 'dark' ? defaultTheme().dark : defaultTheme().light;
  const look: DerivedLook = deriveLook(palette, DEFAULT_COLOR_MODE, DEFAULT_APPEARANCE);
  const vars: Record<string, string> = { ...paletteToCssVars(look.palette), ...materialCssVars(look) };
  if (look.tokens !== null && look.tokens.spec !== null) vars[CHROME_COLOR_VAR] = toCssValue(groundBase(look.tokens.hue, look.tokens.spec));
  const declarations: string = Object.entries(vars).map(([name, value]: [string, string]): string => `${name}: ${value.replace(/"/g, "'")}`).join('; ');
  const glass: string = look.choice.material === 'glass' ? ` data-glass="${look.choice.strength}"` : '';
  return { attributes: `data-material="${look.choice.material}"${glass}`, declarations };
}

export function withFirstPaintDefaults(html: string): string {
  if (!HTML_TAG.test(html)) throw new Error('index.html does not open with <html lang="en">, so the first-paint defaults have nowhere to go');
  const look = firstPaintLook();
  return html.replace(HTML_TAG, `<html lang="en" class="${DEFAULT_COLOR_MODE}" ${look.attributes} style="font-size: ${DEFAULT_ROOT_FONT_PX}px; ${look.declarations}">`);
}

export function firstPaintHtml(): Plugin {
  return { name: PLUGIN_NAME, transformIndexHtml: { order: 'pre', handler: withFirstPaintDefaults } };
}
