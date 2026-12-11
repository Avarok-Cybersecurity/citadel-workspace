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

const HTML_TAG: RegExp = /<html lang="en">/;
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

export function withFirstPaintDefaults(html: string): string {
  if (!HTML_TAG.test(html)) throw new Error('index.html does not open with <html lang="en">, so the first-paint defaults have nowhere to go');
  const look: { attributes: string; declarations: string; } = firstPaintLook();
  return html.replace(HTML_TAG, `<html lang="en" class="${DEFAULT_COLOR_MODE}" ${look.attributes} style="font-size: ${DEFAULT_ROOT_FONT_PX}px; ${look.declarations}">`);
}

export function firstPaintHtml(): Plugin {
  return { name: PLUGIN_NAME, transformIndexHtml: { order: 'pre', handler: withFirstPaintDefaults } };
}
