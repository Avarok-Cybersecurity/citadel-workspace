/**
 * In-page measurements for the phone gates (pass them to `page.evaluate`). Each returns a list of
 * problems, empty when the page fits. Geometry and computed style only: what the DOM says about an
 * element is not what a person sees (memory "Visual properties need geometric assertions").
 *
 * `fitProblems(minFontPx)`:
 * - something runs off the side of the screen. Not `scrollWidth > innerWidth`: index.css sets
 *   `overflow-x: hidden` on html and body, so the document never measures wider (a 600px element
 *   added to a 390px page left it at 390) and the overflow is cut off at the edge instead. An
 *   element partly on screen and partly past an edge, with nothing but the page clipping it, is
 *   what a person sees as cut off; one wholly off screen (a closed drawer) is not;
 * - a text control a person can see computes under `minFontPx` (iOS Safari zooms the page in on
 *   focusing one, and never zooms back out);
 * - an element sticks out of the flex parent that sizes it, which no document-width check can see:
 *   it stays on screen and is drawn over its sibling (memory "Overflow checks miss sibling
 *   collisions"). A parent that clips or scrolls cannot leak a child; a deliberately pulled-out
 *   child (absolute, fixed, negative margin) is the design.
 *
 * `dialogProblems([height, top])`: with the keyboard open, so that only `height` px from `top` are
 * visible, every dialog someone types in is wholly visible. Publishes what keyboard-inset.ts would, as
 * most scenarios have no shell to. A panel as tall as the page is not a dialog centred over it: it
 * scrolls, and the browser pans it to the focused field.
 *
 * `smallTargets([selector, minPx, except])`: every visible control under `selector` whose box is smaller than
 * `minPx` on either side, leaving out those that match `except`.
 */
export function fitProblems(minFontPx) {
  const name = (el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[data-testid=${el.dataset.testid}]` : ''}.${String(el.className).split(' ').slice(0, 4).join('.')}`.slice(0, 120);
  const seen = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // A scroller built to page sideways (x scroll-snap: the week's day columns). Not any scroll area: a
  // pane set to scroll both ways that an oversized child forces sideways is the bug, not the design.
  const inSideScroller = (el) => {
    for (let a = el.parentElement; a !== null; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && /\b(x|inline|both)\b/.test(cs.scrollSnapType)) return true;
    }
    return false;
  };
  const clippedBelowThePage = (el) => {
    for (let a = el.parentElement; a !== null && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== 'visible') return true;
    }
    return false;
  };
  const found = [];
  const edge = window.innerWidth;
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.left >= edge || r.right <= 0 || (r.left >= -1 && r.right <= edge + 1)) continue;
    if (!seen(el) || inSideScroller(el) || clippedBelowThePage(el)) continue;
    found.push(`${name(el)} runs off the screen (${Math.round(r.left)}..${Math.round(r.right)} of ${edge}px)`);
  }
  const controls = document.querySelectorAll("input:not([type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file'], [type='button'], [type='submit'], [type='reset'], [type='image'], [type='hidden']), textarea, select, [contenteditable]:not([contenteditable='false'])");
  for (const el of controls) {
    const cs = getComputedStyle(el);
    if (!seen(el) || (cs.position === 'absolute' && cs.clip === 'rect(0px, 0px, 0px, 0px)')) continue;
    const size = parseFloat(cs.fontSize);
    if (size < minFontPx) found.push(`${name(el)} is ${size}px, under ${minFontPx}px: iOS zooms the page in when it is focused`);
  }
  for (const el of document.body.querySelectorAll('*')) {
    const parent = el.parentElement;
    if (parent === null || parent === document.body) continue;
    const ps = getComputedStyle(parent);
    if (!ps.display.includes('flex') || ps.overflowX !== 'visible') continue;
    if (inSideScroller(parent)) continue;
    const es = getComputedStyle(el);
    if (es.position === 'absolute' || es.position === 'fixed' || es.display === 'none' || es.visibility === 'hidden') continue;
    if (parseFloat(es.marginLeft) < 0 || parseFloat(es.marginRight) < 0) continue;
    const r = el.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    if (r.width === 0 || pr.width === 0) continue;
    const by = Math.max(r.right - pr.right, pr.left - r.left);
    if (by > 1) found.push(`${name(el)} sticks out of its flex parent ${name(parent)} by ${Math.round(by)}px`);
  }
  return found;
}

export async function dialogProblems([height, top]) {
  const typedIn = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter((d) => d.checkVisibility()
    && d.getBoundingClientRect().height < window.innerHeight - 1
    && d.querySelector("textarea, [contenteditable]:not([contenteditable='false']), input:not([type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file'], [type='button'], [type='submit'])") !== null);
  if (typedIn().length === 0) return [];
  const root = document.documentElement.style;
  root.setProperty('--app-height', `${height}px`);
  root.setProperty('--app-top', `${top}px`);
  await new Promise((done) => setTimeout(done, 250));
  const found = typedIn().map((d) => ({ name: d.dataset.testid ?? d.getAttribute('aria-label') ?? d.textContent.trim().slice(0, 30), ...d.getBoundingClientRect().toJSON() }))
    .filter((d) => d.top < top - 1 || d.bottom > top + height + 1)
    .map((d) => `the dialog "${d.name}" (${Math.round(d.top)}..${Math.round(d.bottom)}) leaves what the keyboard leaves visible (${top}..${top + height})`);
  root.removeProperty('--app-height');
  root.removeProperty('--app-top');
  return found;
}

export function smallTargets([selector, minPx, except]) {
  const found = [];
  for (const el of document.querySelectorAll(`${selector} :is(button, a[href], [role="button"], [role="menuitem"], [role="tab"])`)) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('.sr-only') || (except !== undefined && el.matches(except))) continue;
    const r = el.getBoundingClientRect();
    if (r.width < minPx - 0.5 || r.height < minPx - 0.5) {
      found.push(`${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? el.tagName} is ${Math.round(r.width)}x${Math.round(r.height)}, under ${minPx}px`);
    }
  }
  return found;
}

/**
 * Replaces `window.visualViewport` with one the gate drives, before the app loads (an init script),
 * so a check can do what iOS does when the keyboard opens: shrink the visual viewport and pan it,
 * leaving the layout viewport at full size. `window.__keyboard(height, offsetTop)` moves it.
 * Playwright cannot open a real iOS keyboard; this is the part of it the shell reacts to.
 */
export function installDrivenViewport() {
  // Undriven, it is the layout viewport, read live: innerHeight is not settled when an init script runs.
  let driven = null;
  const viewport = new EventTarget();
  Object.defineProperties(viewport, {
    height: { get: () => driven?.height ?? window.innerHeight },
    width: { get: () => window.innerWidth },
    offsetTop: { get: () => driven?.offsetTop ?? 0 },
    pageTop: { get: () => driven?.offsetTop ?? 0 },
    offsetLeft: { value: 0 }, pageLeft: { value: 0 }, scale: { value: 1 },
  });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => viewport });
  window.__keyboard = (height, offsetTop) => {
    driven = height === null ? null : { height, offsetTop };
    viewport.dispatchEvent(new Event('resize'));
    viewport.dispatchEvent(new Event('scroll'));
  };
}
