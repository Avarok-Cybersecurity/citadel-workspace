/** What only a dressed conversation (the "landscape" skin, look-states.ts) has to hold. */

const LOOK = '[data-testid="app-look"]';

/** Names wrap: nothing of the look is cut with dots, clamped to lines, or clipped by its own box. */
export async function cutsNothing(page, label, check) {
  const cut = await page.locator(`${LOOK} *`).evaluateAll((els) => els.flatMap((el) => {
    const s = getComputedStyle(el);
    // Words kept for a screen reader alone (a 1px box) are not shown, so cannot be cut.
    if (el.closest('.al-sr, svg, select, textarea') !== null || el.getBoundingClientRect().width <= 1 || el.children.length > 0 || (el.textContent ?? '').trim() === '') return [];
    const clipped = s.overflow !== 'visible' && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    return s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' || s.whiteSpace === 'nowrap' && el.scrollWidth > el.clientWidth + 1 || clipped ? [`${el.className} "${el.textContent.slice(0, 30)}"`] : [];
  }));
  check(cut.length === 0, `${label}: no words are cut or shortened${cut.length ? `: ${cut.slice(0, 3).join(' | ')}` : ''}`);
}

/** Words on a card or a strip never touch its edge. */
export async function keepsOffTheEdge(page, label, check) {
  const near = await page.locator(`${LOOK} :is(.al-glass, .al-notice, .al-status) p, ${LOOK} .al-notice span`).evaluateAll((els) => els.flatMap((el) => {
    const card = el.closest('.al-glass, .al-notice, .al-status');
    const range = document.createRange();
    range.selectNodeContents(el);
    const words = range.getBoundingClientRect(), box = card.getBoundingClientRect();
    if (words.width <= 1 || el.closest('.al-sr') !== null) return [];
    return words.left - box.left < 12 || box.right - words.right < 12 ? [`"${el.textContent.slice(0, 30)}" ${Math.round(words.left - box.left)}px`] : [];
  }));
  check(near.length === 0, `${label}: words keep 12px from the edge of their card${near.length ? `: ${near.slice(0, 3).join(' | ')}` : ''}`);
}

/** What was said above the parties has its answer beside it, and nothing else offers it again. */
export async function answersBesideTheNotice(page, label, check) {
  const notice = page.locator(`${LOOK} .al-notice`);
  const beside = await notice.getByRole('button').count();
  const all = await page.locator(LOOK).getByRole('button', { name: 'Try again' }).count();
  check(beside === 1 && all === 1, `${label}: "Try again" is there once, beside what happened (${beside} of ${all})`);
}

/** Blur costs frames: only the pill and the message box have it, and with solid surfaces none. */
export async function blursLittle(page, label, check) {
  const blurred = await page.locator(`${LOOK} *`).evaluateAll((els) => els.filter((el) => {
    const s = getComputedStyle(el);
    return (s.backdropFilter ?? s.webkitBackdropFilter ?? 'none') !== 'none';
  }).length);
  check(blurred <= 2, `${label}: at most two blurred layers (${blurred})`);
}

/** Every stop of the keyboard inside the look shows the look's ring. */
export async function ringsEveryStop(page, label, check, key = 'Tab') {
  await page.locator('[data-testid="app-look-scroll"]').evaluate((el) => { el.scrollTop = 0; });
  await page.locator('[data-testid="app-conversation-frame"]').evaluate((el) => { el.tabIndex = -1; el.focus(); });
  const bare = [];
  let stops = 0;
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press(key);
    const at = await page.evaluate((look) => {
      const el = document.activeElement;
      if (el === null || el.closest(look) === null) return null;
      const s = getComputedStyle(el);
      return { name: el.getAttribute('aria-label') ?? el.textContent?.slice(0, 24) ?? el.tagName, ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 3 };
    }, LOOK);
    if (at === null) { if (stops > 0) break; continue; }
    stops += 1;
    if (!at.ring) bare.push(at.name);
  }
  check(stops > 0 && bare.length === 0, `${label}: ${stops} keyboard stops, each with a 3px ring${bare.length ? `; without: ${bare.join(' | ')}` : ''}`);
}

/** A page whose system asks for less transparency gets opaque cards and no blur. Chromium only: it alone can be asked. */
export async function goesSolidWhenAsked(page, open, state, label, check) {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await open(`state=${state}`);
  const seen = await page.locator(`${LOOK} .al-glass`).evaluateAll((els) => els.map((el) => {
    const s = getComputedStyle(el);
    return { fill: s.backgroundImage, blur: s.backdropFilter };
  }));
  const through = seen.filter((s) => /rgba\([^)]*,\s*0?\.\d+\)/.test(s.fill) || s.blur !== 'none');
  check(seen.length > 0 && through.length === 0, `${label}: with reduced transparency, ${seen.length} cards are solid and none is blurred${through.length ? ` (${through.length} are not: ${through[0].fill})` : ''}`);
  await session.send('Emulation.setEmulatedMedia', { features: [] });
  await session.detach();
}

/** Under reduced motion nothing of the look runs. */
export async function standsStill(page, label, check) {
  const running = await page.evaluate((look) => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.(look)).length, LOOK);
  check(running === 0, `${label}: nothing moves under reduced motion (${running} running)`);
}

/** Opened, the newest note is whole above the message box: the box never lies over what was written. */
export async function coversNoNote(page, label, check) {
  const seen = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="app-look-composer"]');
    const notes = document.querySelector('.al-pane-talk > .al-glass');
    const scroller = document.querySelector('[data-testid="app-look-scroll"]');
    if (box === null || notes === null || scroller === null || getComputedStyle(box).display === 'none') return null;
    return { box: box.getBoundingClientRect().top, notes: notes.getBoundingClientRect().bottom, left: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight, pad: getComputedStyle(scroller).paddingBottom, pos: getComputedStyle(box).bottom };
  });
  if (seen === null) return;
  check(seen.box >= seen.notes - 1, `${label}: the message box starts below the newest note (box ${Math.round(seen.box)}, notes end ${Math.round(seen.notes)}; ${Math.round(seen.left)}px left to scroll, padding ${seen.pad}, bottom ${seen.pos})`);
}

/**
 * With three columns the conversation opens whole: the title, the machines and the work in
 * place, the newest note in view, and only the notes scroll. Narrower, the page scrolls as one.
 */
export async function opensWhole(page, label, check) {
  const seen = await page.evaluate(() => {
    const place = document.querySelector('[data-testid="app-look"]');
    const notes = document.querySelector('.al-pane-talk > .al-glass');
    const last = [...document.querySelectorAll('[data-testid="app-note"]')].at(-1);
    if (place === null || notes === null || last === undefined || place.clientWidth < 1100) return [...document.querySelectorAll('[hidden]')].filter((el) => el.getClientRects().length > 0).map((el) => `a hidden ${el.className} is drawn`);
    const within = place.getBoundingClientRect();
    const out = [];
    for (const [name, sel] of [['title', '[data-testid="app-look-title"]'], ['machines', '.al-parties'], ['work', '[data-testid="app-conversation-asides"]'], ['message box', '[data-testid="app-look-composer"]']]) {
      const el = document.querySelector(sel);
      if (el === null) continue;
      const r = el.getBoundingClientRect();
      if (r.top < within.top - 1 || r.top > within.bottom) out.push(`the ${name} starts at ${Math.round(r.top - within.top)}`);
    }
    const end = last.getBoundingClientRect().bottom - notes.getBoundingClientRect().bottom;
    if (end > 1) out.push(`the newest note ends ${Math.round(end)}px under its card`);
    if (notes.getBoundingClientRect().bottom > within.bottom + 1) out.push('the notes run under the edge');
    if (notes.clientHeight < 200) out.push(`the notes have ${notes.clientHeight}px`);
    for (const el of document.querySelectorAll('[hidden]')) if (el.getClientRects().length > 0) out.push(`a hidden ${el.className} is drawn`);
    return out;
  });
  check(seen.length === 0, `${label}: three columns open whole, the newest note in view (${seen.join('; ')})`);
}

/** Steps that only explain stand in one row or one column: never two and one, which leaves a hole. */
export async function stepsLeaveNoHole(page, label, check) {
  const seen = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="app-look-steps"][data-row="yes"]');
    if (row === null) return null;
    const boxes = [...row.children].map((el) => el.getBoundingClientRect());
    return { tops: new Set(boxes.map((b) => Math.round(b.top))).size, lefts: new Set(boxes.map((b) => Math.round(b.left))).size, n: boxes.length };
  });
  if (seen === null) return;
  check(seen.tops === 1 || seen.lefts === 1, `${label}: ${seen.n} explaining steps stand in one row or one column (${seen.tops} rows, ${seen.lefts} columns)`);
}
