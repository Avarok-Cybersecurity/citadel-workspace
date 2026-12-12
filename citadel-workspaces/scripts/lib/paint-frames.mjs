/**
 * Records what a page load paints, frame by frame, and judges it.
 *
 * RECORD_FRAMES runs in the page from its first instant (an init script) and, on every animation
 * frame, lists the text a person could see: rendered, inside the viewport, not transparent, not
 * screen-reader-only, each with its layout position (offsetLeft/Top, which ignore transforms, so a
 * fade or slide animation is not mistaken for a shift). A frame is kept only when that list, the
 * <html> class or the body's background changed. Chromium's layout-shift entries are summed too.
 *
 * Overlays are left out (OVERLAYS): dialogs, toasts and the status banners report the agent's and
 * the network's state on their own clock (with no agent, a retry countdown ticks every second),
 * which is not what the page paints while it opens. A loading screen is not an overlay: it is judged.
 *
 * analyseFrames is pure: given the frames and the text the screen may show while it loads, it
 * returns the settled screen's text, every other text that was painted (with when), and every
 * painted text that moved.
 */

/** Dialogs, Sonner's toasts and the app's banner layer (tailwind.config.ts zIndex.banner). */
export const OVERLAYS = '[role="dialog"],[role="alertdialog"],[data-sonner-toaster],.z-banner';

/** Runs in the page, given OVERLAYS. Results: window.__paintFrames, window.__paintCls (null where not reported). */
export const RECORD_FRAMES = (overlays) => {
  const frames = [];
  window.__paintFrames = frames;
  window.__paintCls = null;
  if ((PerformanceObserver.supportedEntryTypes ?? []).includes('layout-shift')) {
    window.__paintCls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const inPage = (e.sources ?? []).some((src) => src.node instanceof Element ? src.node.closest(overlays) === null : src.node?.parentElement?.closest(overlays) === null);
        if (!e.hadRecentInput && inPage) window.__paintCls += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  }
  const layoutPosition = (el) => {
    let x = 0; let y = 0;
    for (let e = el; e instanceof HTMLElement; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    return { x, y };
  };
  const seen = (el) => {
    if (el.closest('script,style,noscript,template,.sr-only') || el.closest(overlays)) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || (e === el && cs.visibility !== 'visible')) return false;
      opacity *= Number(cs.opacity);
      if (opacity < 0.05) return false;
    }
    return true;
  };
  const visibleText = () => {
    const out = [];
    if (!document.body) return out;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent.replace(/\s+/g, ' ').trim();
      const el = n.parentElement;
      if (text === '' || el === null || !seen(el)) continue;
      out.push({ text, ...layoutPosition(el) });
    }
    return out;
  };
  let last = '';
  const tick = () => {
    const texts = visibleText();
    const cls = document.documentElement.className;
    const background = document.body ? getComputedStyle(document.body).backgroundColor : '';
    const key = JSON.stringify([texts, cls, background]);
    if (key !== last) { last = key; frames.push({ t: Math.round(performance.now()), texts, cls, background }); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const SHIFT_PX = 2; // below this a move is subpixel rounding, not a shift

/** Keys each text by its occurrence order, so a repeated label is told apart from its twin. */
function keyed(texts) {
  const count = new Map();
  return texts.map((entry) => {
    const n = count.get(entry.text) ?? 0;
    count.set(entry.text, n + 1);
    return { key: `${entry.text}#${n}`, entry };
  });
}

/**
 * @param frames {{ t: number, texts: { text: string, x: number, y: number }[] }[]}
 * @param options {{ allowed: string[] }} text the loading screen may show before the settled one
 */
export function analyseFrames(frames, { allowed }) {
  if (frames.length === 0) throw new Error('no frames were recorded: there is nothing to judge');
  const final = frames[frames.length - 1].texts.map((e) => e.text);
  const permitted = new Set([...final, ...allowed]);
  const foreign = [];
  const open = new Map();
  for (const f of frames) {
    const here = new Set(f.texts.map((e) => e.text).filter((text) => !permitted.has(text)));
    for (const text of here) if (!open.has(text)) open.set(text, f.t);
    for (const [text, from] of open) {
      if (here.has(text)) continue;
      foreign.push({ text, from, until: f.t });
      open.delete(text);
    }
  }
  const shifts = [];
  const lastAt = new Map();
  for (const f of frames) {
    for (const { key, entry } of keyed(f.texts)) {
      const before = lastAt.get(key);
      const to = { x: entry.x, y: entry.y };
      if (before && Math.max(Math.abs(before.x - to.x), Math.abs(before.y - to.y)) > SHIFT_PX) {
        shifts.push({ text: entry.text, t: f.t, from: before, to });
      }
      lastAt.set(key, to);
    }
  }
  return { final, foreign, shifts };
}
