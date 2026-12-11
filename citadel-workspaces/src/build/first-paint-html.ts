/**
 * Writes the app's first-paint defaults (lib/first-paint-defaults.ts) onto index.html's <html>, so
 * the page paints in them before the bundle runs. Not an inline script: the CSP allows none
 * (script-src has no 'unsafe-inline'), which is also why next-themes' own pre-paint script never ran.
 * A member whose saved theme or font size differs sees one swap, when the app applies it.
 */
import type { Plugin } from 'vite';
import { DEFAULT_COLOR_MODE, DEFAULT_ROOT_FONT_PX } from '../lib/first-paint-defaults';

const HTML_TAG: RegExp = /<html lang="en">/;
/** Vite's name for the plugin (a build step, not a page event). */
const PLUGIN_NAME: string = 'first-paint-defaults';

/** `html` with the defaults on its <html> tag; throws if the tag is not the one index.html opens with. */
export function withFirstPaintDefaults(html: string): string {
  if (!HTML_TAG.test(html)) throw new Error('index.html does not open with <html lang="en">, so the first-paint defaults have nowhere to go');
  return html.replace(HTML_TAG, `<html lang="en" class="${DEFAULT_COLOR_MODE}" style="font-size: ${DEFAULT_ROOT_FONT_PX}px">`);
}

export function firstPaintHtml(): Plugin {
  return { name: PLUGIN_NAME, transformIndexHtml: { order: 'pre', handler: withFirstPaintDefaults } };
}
