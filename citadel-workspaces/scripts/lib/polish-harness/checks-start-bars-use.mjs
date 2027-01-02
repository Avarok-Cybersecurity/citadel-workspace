import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { tabKey } from './checks-home.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { forEveryStyle } from './start-bar-styles.mjs';

/**
 * How a start bar is used, in every bar and look: walked by the keyboard with a ring that shows
 * against what is painted, a window's name said to a mouse, a key and a finger where the bar shows
 * only its picture, a call and the VPN that answer, motion stilled when asked for, a maximised
 * window that leaves the bar its room.
 */
const phoneOf = (viewport) => viewport.width < 768;
const bar = (page) => page.locator('.sb');
async function shown(page, address) { await page.goto(address); await bar(page).waitFor(); await settled(page); }

/** In the page: how many pixels of `after` differ from `before` by 3:1 or more. */
async function changedBy3({ before, after }) {
  const pixels = async (png) => { const image = new Image(); image.src = `data:image/png;base64,${png}`; await image.decode(); const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0); return ctx.getImageData(0, 0, c.width, c.height).data; };
  const lum = (r, g, b) => { const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const [a, b] = [await pixels(before), await pixels(after)];
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) { const one = lum(a[i], a[i + 1], a[i + 2]), two = lum(b[i], b[i + 1], b[i + 2]); if ((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05) >= 3) changed += 1; }
  return changed;
}
const STOPS = '.sb button:not(:disabled), .sb input';
const stops = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((el) => el.closest('.desk-zz-card, [role="menu"]') === null).map((el, i) => { el.dataset.stop = String(i); const r = el.closest('label')?.getBoundingClientRect() ?? el.getBoundingClientRect(); return { what: el.getAttribute('aria-label') ?? el.dataset.testid, x: r.x, y: r.y, w: r.width, h: r.height }; }), STOPS);

async function aBarIsWalkedByKeysAndItsRingShows({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await shown(page, url('bar-full', '&call&vpn=on&vpnOpens'));
  const all = await stops(page);
  assert.ok(all.length >= 16, `only ${all.length} stops in the fullest bar`);
  const clip = (s) => ({ x: Math.max(0, s.x - 5), y: Math.max(0, s.y - 5), width: Math.min(viewport.width - Math.max(0, s.x - 5), s.w + 10), height: Math.min(viewport.height - Math.max(0, s.y - 5), s.h + 10) });
  const before = [];
  for (const s of all) before.push((await page.screenshot({ clip: clip(s) })).toString('base64'));
  // A key first, so the browser rings what takes the keyboard; then from the first stop on, by the engine's every-control key alone.
  await page.keyboard.press(tabKey(page));
  await page.locator('[data-stop="0"]').focus();
  const walked = [];
  for (let press = 0; press < 120 && walked.length < all.length; press += 1) {
    const at = await page.evaluate(() => document.activeElement?.dataset.stop ?? null);
    if (at !== null && walked[walked.length - 1] !== Number(at)) {
      walked.push(Number(at));
      await settled(page);
      const ring = await page.evaluate(changedBy3, { before: before[Number(at)], after: (await page.screenshot({ clip: clip(all[Number(at)]) })).toString('base64') });
      const s = all[Number(at)];
      assert.ok(ring >= s.w + s.h, `the ring round "${s.what}" changes ${ring} pixels by 3:1, of a ${s.w}x${s.h} control`);
    }
    await page.keyboard.press(tabKey(page));
  }
  assert.deepEqual(walked, all.map((_, i) => i), 'Tab does not reach every control of the bar in its order');
}

/** Where the bar shows a window by its picture alone, its name is said to a mouse, to the keyboard and after a touch. */
async function aWindowSaysItsNameToEveryPointer({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  // A window alone or an app's windows together, shown by a picture and no name.
  const unnamed = '.sb-win:not([data-named="true"]):not([data-testid="desk-task-more"])';
  // Shown is drawn and in front: opaque, visible, and what a press at its middle would meet if it took presses.
  const said = (on) => on.evaluate((el) => {
    const tip = el.querySelector('.sb-tip');
    const r = tip.getBoundingClientRect();
    const style = getComputedStyle(tip);
    tip.style.pointerEvents = 'auto';
    const inFront = tip.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    tip.style.pointerEvents = '';
    return { shown: style.opacity === '1' && style.visibility === 'visible' && style.display !== 'none' && r.width > 0 && inFront, text: tip.textContent, inside: r.x >= 0 && r.right <= innerWidth && r.y >= 0, label: el.getAttribute('aria-label') };
  });
  const check = (m, how) => { assert.ok(m.shown, `${how}: the name is not shown`); assert.ok(m.text.length > 0 && m.label.startsWith(m.text.split(' · ')[0]), `${how}: it says "${m.text}" of "${m.label}"`); assert.ok(m.inside, `${how}: the name leaves the screen`); };
  await shown(page, url('bar-full'));
  const plate = page.locator(unnamed).first();
  assert.ok(await page.locator(unnamed).count() > 0, 'the fullest bar names every window, so nothing was measured');
  assert.equal((await said(plate)).shown, false, 'a name is shown before anything points at its window');
  await plate.hover();
  await settled(page);
  check(await said(plate), 'a mouse');
  await page.mouse.move(2, 2);
  await page.keyboard.press(tabKey(page));
  await plate.focus();
  await settled(page);
  check(await said(plate), 'the keyboard');
  // A finger can neither point nor focus. A window alone says its name for a moment after the press; an app's
  // windows together open their list, which names each, and the name above does not stand behind it.
  const context = await newParityContext(page.context().browser(), { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const tablet = await context.newPage();
    await shown(tablet, url('bar-day-quiet'));
    const alone = tablet.locator(`${unnamed}:not([data-many="true"])`);
    assert.ok(await alone.count() > 0, 'under a finger at 768px every window alone has its name, so nothing was measured');
    await alone.first().tap();
    await tablet.locator('.sb-win[data-said="true"]').waitFor();
    await settled(tablet);
    check(await said(tablet.locator('.sb-win[data-said="true"]').first()), 'a finger');
    await shown(tablet, url('bar-full'));
    const many = tablet.locator('.sb-win[data-many="true"]:not([data-testid="desk-task-more"])').first();
    const windows = Number(/(\d+) windows/.exec(await many.getAttribute('aria-label'))[1]);
    await many.tap();
    await tablet.getByTestId('desk-task-list').waitFor();
    await settled(tablet);
    assert.equal(await tablet.getByTestId('desk-task-list').locator('.desk-menu-item').count(), windows, 'the list a finger opens does not name every window of the app');
    assert.equal((await said(many)).shown, false, 'the app\'s name stands behind the list of its windows');
  } finally {
    await context.close();
  }
}
aWindowSaysItsNameToEveryPointer.colourBlind = true;

/** A call goes back to its call; one nobody here saw begin shows no made-up time; the VPN is a button only where it leads somewhere. */
async function aCallAndTheVpnAnswer({ page, url, viewport }) {
  await shown(page, url('bar-day-quiet', '&call&vpn=blocked&vpnOpens'));
  const call = page.getByTestId('desk-call');
  assert.match(await call.getAttribute('aria-label'), /Mara Okafor/);
  await call.click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.deskCall), 'back', 'the call in the bar does not go back to the call');
  if (!phoneOf(viewport)) {
    assert.match(await call.innerText(), /12:48/);
    const vpn = page.getByTestId('desk-vpn');
    assert.equal(await vpn.evaluate((el) => el.tagName), 'BUTTON');
    assert.match(await vpn.innerText(), /blocked/i, 'the VPN says its state only by its colour');
    await vpn.click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.deskVpn), 'open');
  }
  await shown(page, url('bar-day-quiet', phoneOf(viewport) ? '&vpn=reconnecting' : '&call=late&vpn=reconnecting'));
  const sign = page.getByTestId('desk-vpn');
  assert.equal(await sign.evaluate((el) => `${el.tagName} ${el.getAttribute('role')}`), 'SPAN img', 'a VPN sign that leads nowhere is a button');
  assert.match(await sign.getAttribute('aria-label'), /reconnect/i);
  if (!phoneOf(viewport)) assert.doesNotMatch(await page.getByTestId('desk-call').innerText(), /\d/, 'a call nobody here saw begin shows a time');
}
aCallAndTheVpnAnswer.colourBlind = true;

/** The gate runs with reduced motion: nothing in the bar moves then, and with motion allowed something does, so the first is not true of a bar that never moves. */
async function aBarIsStillWhenAskedFor({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.sb') != null).length);
  await shown(page, url('bar-day', '&call'));
  assert.equal(await moving(), 0, 'something in the bar moves though less motion was asked for');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(url('bar-day', '&call'));
  await bar(page).waitFor();
  await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'running' && a.effect?.target?.closest?.('.sb') != null));
}
aBarIsStillWhenAskedFor.colourBlind = true;

/** A window that fills the screen ends where the bar begins (where a bar sinks under it, where the line it leaves begins), and the bar keeps everything it holds. */
async function aMaximisedWindowLeavesTheBarItsRoom({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await shown(page, url('bar-maximised'));
  // The desktop's room is measured again when the look's own sheet arrives and the top bar takes its height: the
  // window follows within a frame or two. What is judged is where it comes to rest, and it has five seconds to.
  await page.waitForFunction(() => document.querySelector('[data-testid="desk-window-1"]').getBoundingClientRect().bottom <= (document.querySelector('.sb-line') ?? document.querySelector('.sb')).getBoundingClientRect().y + 0.5, null, { timeout: 5000 }).catch(() => undefined);
  const m = await page.evaluate(() => { const r = (el) => el.getBoundingClientRect(); const win = r(document.querySelector('[data-testid="desk-window-1"]')), foot = r(document.querySelector('.sb-line') ?? document.querySelector('.sb')); return { window: win.bottom, bar: foot.y, wide: win.width, screen: innerWidth, front: document.querySelector('.sb [aria-pressed="true"][data-testid="desk-task-1"]') !== null, filled: document.querySelector('.sb').dataset.filled }; });
  assert.ok(m.window <= m.bar + 0.5, `the maximised window ends at ${m.window}, under the bar that begins at ${m.bar}`);
  assert.ok(m.bar - m.window <= 12, `the maximised window ends ${m.bar - m.window}px short of the bar`);
  assert.equal(m.wide, m.screen);
  assert.ok(m.front, 'the maximised window is not the one the bar marks as in front');
  assert.equal(m.filled, 'true');
}
aMaximisedWindowLeavesTheBarItsRoom.colourBlind = true;

export const START_BAR_USE_CHECKS = forEveryStyle({ aBarIsWalkedByKeysAndItsRingShows, aWindowSaysItsNameToEveryPointer, aCallAndTheVpnAnswer, aBarIsStillWhenAskedFor, aMaximisedWindowLeavesTheBarItsRoom });
