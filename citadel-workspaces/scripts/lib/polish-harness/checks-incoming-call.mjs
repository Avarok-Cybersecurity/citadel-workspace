/**
 * A ringing call can be answered on a phone, whatever the person is doing: with the keyboard up,
 * with it closed, and with the phone on its side. The card takes no focus, so a call that rings
 * while someone types leaves the keyboard where it is. Measured on the buttons, not only the card,
 * at its tallest (a video call) and as it rings in the app.
 */
const SCENES = ['call-over-white', 'call-incoming'];
/** What a 340px keyboard leaves of the 844px page, panned as iOS pans it. */
const ABOVE_THE_KEYBOARD = { height: 504, top: 300 };

/** The card and its buttons: each wholly inside the visible part, whole, and the thing a tap there reaches. */
function cardProblems(visible) {
  const root = document.documentElement.style;
  const { height, top } = visible ?? { height: window.innerHeight, top: 0 };
  if (visible === null) { root.removeProperty('--app-height'); root.removeProperty('--app-top'); }
  else { root.setProperty('--app-height', `${height}px`); root.setProperty('--app-top', `${top}px`); }
  const card = document.querySelector('[data-testid="incoming-call-card"]');
  if (card === null) return ['no call is ringing'];
  const buttons = [...card.querySelectorAll('button')];
  const names = buttons.map((b) => b.dataset.testid);
  const found = ['incoming-call-decline', 'incoming-call-accept'].filter((id) => !names.includes(id)).map((id) => `there is no ${id}`);
  for (const el of [card, ...buttons]) {
    const r = el.getBoundingClientRect();
    const name = el.dataset.testid ?? el.textContent.trim();
    if (r.top < top || r.bottom > top + height || r.left < 0 || r.right > window.innerWidth) {
      found.push(`${name} (${Math.round(r.left)}..${Math.round(r.right)} by ${Math.round(r.top)}..${Math.round(r.bottom)}) leaves the visible part (${top}..${top + height})`);
    }
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) found.push(`${name} cuts off what is in it`);
    if (el !== card && !el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2))) found.push(`a tap in the middle of ${name} does not reach it`);
  }
  return found;
}

export async function aRingingCallCanBeAnswered({ page, url, viewport }) {
  const onItsSide = { width: viewport.height, height: viewport.width };
  const ways = [['with the keyboard up', viewport, ABOVE_THE_KEYBOARD], ['with the keyboard closed', viewport, null], ['on its side', onItsSide, null]];
  const found = [];
  try {
    for (const scene of SCENES) {
      await page.goto(url(scene));
      await page.locator('[data-testid="incoming-call-card"]').waitFor();
      for (const [way, size, visible] of ways) {
        await page.setViewportSize(size);
        for (const problem of await page.evaluate(cardProblems, visible)) found.push(`${scene} ${way}: ${problem}`);
      }
    }
  } finally {
    await page.setViewportSize(viewport);
  }
  if (found.length > 0) throw new Error(found.join('\n        '));
}
