/**
 * A harness page that prepares itself, for a browser nothing can drive: Safari in the iOS simulator
 * is opened by URL and photographed (scripts/ios-safari-shots.mjs), with no way to click or to read
 * the page. So the URL says what to do, and the page does it once it has drawn:
 *
 *   ?open=<selector>    press that control (opens a menu, a drawer, a dialog)
 *   ?layer=<selector>   mark that layer's corners with two coloured squares, so its place in a
 *                       photograph of the whole screen can be found whatever the browser's chrome
 *   ?hidetext=1         take the layer's text and icons away, leaving what they sat on
 *   ?watch=<selector>   say, in a line only accessibility reads, where that scroller is and what the
 *                       viewport measures: the one thing a driver (scripts/ios-safari-drive.mjs, whose
 *                       `list` step prints it) cannot otherwise learn from a page
 *
 * Two photographs of the same URL, with and without hidetext, are enough to measure contrast as
 * painted: where they differ is the text, in the first is its colour, in the second what it sits on.
 * (The page cannot send its own measurements anywhere: Safari in the simulator delivered no request
 * from a loopback page to a second loopback port, so everything is read from the photographs.)
 *
 * Nothing here runs unless the URL asks: a page without these parameters is untouched.
 */
import { describeLayer, hideTextCss } from './polish-harness/painted-contrast.mjs';

const SETTLE_MS: number = 1500;
const MARK_PX: number = 10;
/** Colours no interface paints, in corners no text reaches. */
export const PROBE_MARKS: { readonly start: string; readonly end: string } = { start: 'rgb(255, 0, 255)', end: 'rgb(0, 255, 255)' };

const later = (ms: number): Promise<void> => new Promise((resolve: () => void): void => { setTimeout(resolve, ms); });

function press(element: Element): void {
  // Radix opens its menus on pointerdown; a drawer's button wants the click. Both, as a finger gives them.
  element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

function mark(x: number, y: number, colour: string): void {
  const square: HTMLDivElement = document.createElement('div');
  square.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${MARK_PX}px;height:${MARK_PX}px;background:${colour};z-index:2147483647;pointer-events:none`;
  square.dataset.probeMark = '';
  document.body.appendChild(square);
}

/** Starts with this, so a plan can name it as `watch*`. */
export const WATCH_PREFIX: string = 'watch ';

export function watchLine(scroller: Element | null, view: { height: number; offsetTop: number } | null, layoutHeight: number, root: HTMLElement): string {
  const scroll: string = scroller === null ? 'scroller missing' : `scrollTop ${Math.round(scroller.scrollTop)} of ${scroller.scrollHeight - scroller.clientHeight} client ${scroller.clientHeight}`;
  const seen: string = view === null ? 'no visualViewport' : `visual ${Math.round(view.height)} at ${Math.round(view.offsetTop)}`;
  return `${WATCH_PREFIX}${scroll}; ${seen}; layout ${layoutHeight}; keyboard ${root.dataset.keyboard ?? 'closed'}`;
}

function watch(selector: string): void {
  const line: HTMLOutputElement = document.createElement('output');
  line.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
  document.body.appendChild(line);
  const say = (): void => {
    const text: string = watchLine(document.querySelector(selector), window.visualViewport, window.innerHeight, document.documentElement);
    if (line.textContent !== text) line.textContent = text;
  };
  say();
  setInterval(say, 250);
}

export async function runHarnessProbe(params: URLSearchParams = new URLSearchParams(location.search)): Promise<void> {
  const open: string | null = params.get('open');
  const layer: string | null = params.get('layer');
  const watched: string | null = params.get('watch');
  if (watched !== null) watch(watched);
  if (open === null && layer === null) return;
  await later(SETTLE_MS);
  if (open !== null) {
    const control: Element | null = document.querySelector(open);
    if (control !== null) press(control);
    await later(SETTLE_MS);
  }
  if (layer === null) return;
  const described = describeLayer(layer) as { box: { x: number; y: number; width: number; height: number } } | null;
  if (described === null) return;
  if (params.get('hidetext') === '1') {
    const style: HTMLStyleElement = document.createElement('style');
    style.textContent = hideTextCss(layer);
    document.head.appendChild(style);
  }
  const { box } = described;
  mark(box.x, box.y, PROBE_MARKS.start);
  mark(box.x + box.width - MARK_PX, box.y + box.height - MARK_PX, PROBE_MARKS.end);
}
