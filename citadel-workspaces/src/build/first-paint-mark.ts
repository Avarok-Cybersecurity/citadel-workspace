/**
 * The loader index.html shows until the bundle has run: Conduit's own mark with nothing finished,
 * drawn to markup by the build. Markup only, since the page's policy allows no inline script; it
 * fades in by a CSS animation (styles/loading.css), and components/loading/hand-over.ts takes it off.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConduitMark } from '../components/loading/ConduitMark';
import { FIRST_PAINT_ID } from '../components/loading/hand-over';
import { SCREEN_MARK_PX } from '../components/loading/mark-paths';

/** Where index.html wants it. */
export const FIRST_PAINT_MARK_PLACE: string = '<!-- first-paint-mark -->';

export function firstPaintMark(): string {
  const mark: string = renderToStaticMarkup(createElement(ConduitMark, { state: 'run', finished: 0, size: SCREEN_MARK_PX }));
  return `<div id="${FIRST_PAINT_ID}" aria-hidden="true">${mark}</div>`;
}
