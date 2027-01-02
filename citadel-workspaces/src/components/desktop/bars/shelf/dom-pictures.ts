/**
 * A picture of a window, made by the page of its own elements: the window's subtree is copied,
 * put into an SVG `foreignObject` with the page's own style rules, loaded as an image and drawn
 * small onto a canvas. Nothing leaves the page: the copy and its text are dropped when the
 * canvas is drawn, and the canvas is never read back, stored or sent.
 * (docs/plans/start-bar-window-pictures.md says what was tried and why this.)
 *
 * What a copy does not carry is put back: what was typed (never a password), what is ticked,
 * what a canvas or a picture holds. What cannot be read (a frame, a video, a canvas or picture
 * the browser keeps closed) is counted by `holds`, and such a window is not pictured at all.
 */
import type { PictureLimits, PictureTaker, WindowHolds } from '@/lib/desktop/bars/window-pictures';
import { pictureSize } from '@/lib/desktop/bars/window-pictures';

/** What the page cannot see into, or cannot copy without starting it again. */
const OPAQUE: string = 'iframe, object, embed, video, audio';
/** How long a picture may take to decode before it is given up. */
const DECODE_MS: number = 4000;
/** The ancestors are kept for what hangs on them (classes, custom properties), not for where they stand. */
const SHELLS: string = '[data-pic-shell]{display:block!important;position:static!important;inset:auto!important;transform:none!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;overflow:visible!important;opacity:1!important;visibility:visible!important;filter:none!important;clip-path:none!important;contain:none!important;background:none!important;animation:none!important;transition:none!important}'
  + '[data-pic-root]{position:relative!important;left:0!important;top:0!important;transform:none!important;margin:0!important;animation:none!important;transition:none!important;opacity:1!important}'
  + '[data-pic-root] *{animation:none!important;transition:none!important;caret-color:transparent!important}';

/** Whether the browser lets the page read what this draws: a closed one throws when one pixel of it is read back. */
function readable(source: HTMLCanvasElement | HTMLImageElement): boolean {
  const probe: HTMLCanvasElement = document.createElement('canvas');
  probe.width = 1; probe.height = 1;
  const pen: CanvasRenderingContext2D | null = probe.getContext('2d');
  if (pen === null) return false;
  try { pen.drawImage(source, 0, 0, 1, 1); pen.getImageData(0, 0, 1, 1); return true; } catch { return false; }
}
const shown = (image: HTMLImageElement): boolean => image.complete && image.naturalWidth > 0;

function holds(frame: HTMLElement): WindowHolds {
  const closed: number = [...frame.querySelectorAll<HTMLCanvasElement | HTMLImageElement>('canvas, img')]
    .filter((el: HTMLCanvasElement | HTMLImageElement): boolean => (el instanceof HTMLImageElement ? shown(el) && !el.src.startsWith('data:') && !readable(el) : el.width > 0 && el.height > 0 && !readable(el))).length;
  return { elements: frame.querySelectorAll('*').length, frames: frame.querySelectorAll(OPAQUE).length, closedCanvases: closed };
}

/** What `source` shows, as an address the copy can carry with it. */
function carried(source: HTMLCanvasElement | HTMLImageElement, width: number, height: number): string {
  const small: HTMLCanvasElement = document.createElement('canvas');
  small.width = Math.max(1, Math.round(width)); small.height = Math.max(1, Math.round(height));
  small.getContext('2d')?.drawImage(source, 0, 0, small.width, small.height);
  const address: string = small.toDataURL('image/png');
  small.width = 0; small.height = 0;
  return address;
}

/** The copy, with what a copy loses put back. Throws where something in it cannot be read after all. */
function copied(frame: HTMLElement): HTMLElement {
  const copy: HTMLElement = frame.cloneNode(true) as HTMLElement;
  const live: Element[] = [...frame.querySelectorAll('*')];
  const twins: Element[] = [...copy.querySelectorAll('*')];
  live.forEach((el: Element, k: number): void => {
    const twin: Element = twins[k];
    if (el instanceof HTMLTextAreaElement) twin.textContent = el.value;
    else if (el instanceof HTMLInputElement) {
      if (el.type === 'password') twin.removeAttribute('value');
      else if (el.type === 'checkbox' || el.type === 'radio') twin.toggleAttribute('checked', el.checked);
      else twin.setAttribute('value', el.value);
    } else if (el instanceof HTMLCanvasElement) {
      const image: HTMLImageElement = document.createElement('img');
      if (el.width > 0 && el.height > 0) image.setAttribute('src', carried(el, el.clientWidth, el.clientHeight));
      image.setAttribute('style', `${el.getAttribute('style') ?? ''};width:${el.clientWidth}px;height:${el.clientHeight}px`);
      image.className = el.className;
      twin.replaceWith(image);
    } else if (el instanceof HTMLImageElement && shown(el) && !el.src.startsWith('data:')) {
      twin.setAttribute('src', carried(el, el.clientWidth, el.clientHeight));
      twin.removeAttribute('srcset');
    } else if (el instanceof HTMLScriptElement) twin.remove();
  });
  copy.setAttribute('data-pic-root', '');
  return copy;
}

/** An ancestor, bare: its name, its classes and data, and the custom properties written on it. */
function shell(of: Element): Element {
  const bare: Element = of.cloneNode(false) as Element;
  bare.removeAttribute('hidden');
  bare.removeAttribute('id');
  const own: string[] = of instanceof HTMLElement ? [...of.style].filter((name: string): boolean => name.startsWith('--')).map((name: string): string => `${name}:${(of as HTMLElement).style.getPropertyValue(name)}`) : [];
  bare.removeAttribute('style');
  if (own.length > 0) bare.setAttribute('style', own.join(';'));
  bare.setAttribute('data-pic-shell', '');
  return bare;
}

/** The page's rules as text, kept until a sheet comes or goes: reading them all is the costly part. */
let rules: { readonly key: string; readonly text: string } | null = null;
function pageRules(): string {
  const sheets: CSSStyleSheet[] = [...document.styleSheets, ...document.adoptedStyleSheets];
  const counted = (sheet: CSSStyleSheet): number => { try { return sheet.cssRules.length; } catch { return -1; } };
  const key: string = sheets.map(counted).join(',');
  if (rules?.key === key) return rules.text;
  const text: string = sheets.map((sheet: CSSStyleSheet): string => { try { return [...sheet.cssRules].map((rule: CSSRule): string => rule.cssText).join('\n'); } catch { return ''; } }).join('\n');
  rules = { key, text: encodeURIComponent(`${text}\n${SHELLS}`.replaceAll(']]>', ']] >')) };
  return rules.text;
}

/** The copy inside its ancestors' shells, as one SVG an image can load. */
function asImageAddress(frame: HTMLElement, width: number, height: number): string {
  let inside: Element = copied(frame);
  for (let up: Element | null = frame.parentElement; up !== null; up = up.parentElement) {
    const around: Element = shell(up);
    around.append(inside);
    inside = around;
  }
  const markup: string = new XMLSerializer().serializeToString(inside);
  const head: string = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style><![CDATA[`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(head)}${pageRules()}${encodeURIComponent(`]]></style>${markup}</div></foreignObject></svg>`)}`;
}

function decoded(address: string): Promise<HTMLImageElement | null> {
  const image: HTMLImageElement = new Image();
  image.decoding = 'async';
  image.src = address;
  return Promise.race([
    image.decode().then((): HTMLImageElement | null => image, (): HTMLImageElement | null => null),
    new Promise<null>((resolve: (none: null) => void): void => { window.setTimeout((): void => resolve(null), DECODE_MS); }),
  ]);
}

async function take(frame: HTMLElement, limits: PictureLimits): Promise<HTMLCanvasElement | null> {
  // A window put away is not laid out: its size is the one written on it.
  const width: number = frame.offsetWidth > 0 ? frame.offsetWidth : Number.parseFloat(frame.style.width);
  const height: number = frame.offsetHeight > 0 ? frame.offsetHeight : Number.parseFloat(frame.style.height);
  if (!(width > 0 && height > 0)) return null;
  let address: string;
  try { address = asImageAddress(frame, width, height); } catch { return null; }
  const image: HTMLImageElement | null = await decoded(address);
  if (image === null) return null;
  const size: { readonly width: number; readonly height: number } = pictureSize(width, height, limits);
  const picture: HTMLCanvasElement = document.createElement('canvas');
  picture.width = size.width; picture.height = size.height;
  const pen: CanvasRenderingContext2D | null = picture.getContext('2d');
  if (pen === null) return null;
  pen.drawImage(image, 0, 0, size.width, size.height);
  image.src = '';
  return picture;
}

export const DOM_PICTURES: PictureTaker<HTMLElement, HTMLCanvasElement> = {
  // A window that is not drawn (put away) has nothing to picture.
  find: (id: number): HTMLElement | null => {
    const frame: HTMLElement | null = document.querySelector<HTMLElement>(`.desk-window[data-window="${id}"]`);
    return frame !== null && frame.getClientRects().length > 0 && getComputedStyle(frame).visibility === 'visible' ? frame : null;
  },
  holds,
  take,
  free: (picture: HTMLCanvasElement): void => { picture.width = 0; picture.height = 0; },
};
