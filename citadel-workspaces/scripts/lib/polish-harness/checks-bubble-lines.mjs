import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { assertReadsAsPainted } from './checks-home.mjs';

/**
 * What is said about a message stands outside its bubble: the sender's name and the time on one line
 * above somebody else's, the time, the ticks and who saw it on one line below your own. Measured in the
 * real shell (scenarios-space-day), with a mouse and with a finger, because a finger's 44px tick once
 * opened a gap under your own messages alone. The day is a small label in the middle, not a rule.
 */
const measure = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const rows = [...document.querySelectorAll('[data-testid="message-row"]')].map((row) => {
    const bubble = row.querySelector('[data-testid="message-bubble"]');
    const line = row.querySelector('[data-testid="message-who"], [data-testid="message-line"]');
    const tick = row.querySelector('[data-testid="message-status-details-trigger"]');
    return {
      own: row.getAttribute('aria-label') === 'Message from you', row: box(row), bubble: box(bubble),
      inside: bubble.querySelector('[data-testid="message-timestamp"], [data-testid="message-line"]') !== null,
      line: line && { ...box(line), text: line.innerText.replace(/\s+/g, ' ') }, time: box(row.querySelector('[data-testid="message-timestamp"]')),
      tick: tick && box(tick), icon: tick && box(tick.querySelector('svg')),
    };
  });
  const day = document.querySelector('[data-testid="day-label"], [role="separator"]');
  const list = document.querySelector('[role="log"]');
  return { rows, day: { ...box(day), rules: day.parentElement.children.length - 1 }, list: box(list) };
};

function assertLines(m, how) {
  assert.ok(m.rows.length >= 5 && m.rows.some((r) => r.own) && m.rows.some((r) => !r.own), `${how}: the chat did not draw both sides`);
  for (const r of m.rows) {
    const what = `${how}: ${r.own ? 'your own message' : `"${r.line?.text}"`}`;
    assert.ok(!r.inside, `${what} has its time inside the bubble`);
    assert.ok(r.line !== null && r.line.height <= 22, `${what} says who and when on ${r.line === null ? 'no line' : `${Math.round(r.line.height)}px`}`);
    if (r.own) assert.ok(r.line.top >= r.bubble.bottom && r.line.top - r.bubble.bottom <= 6 && Math.abs(r.line.right - r.bubble.right) <= 4, `${what}: its line is not right under the bubble's end`);
    else assert.ok(r.line.bottom <= r.bubble.top && r.bubble.top - r.line.bottom <= 6 && Math.abs(r.line.left - r.bubble.left) <= 1, `${what}: its line is not right above the bubble's start`);
    // 4px from the time, as in the approved picture, and whole: past the log's edge it is cut.
    if (r.icon !== null) {
      const gap = r.icon.left - r.time.right;
      assert.ok(gap >= 3.5 && gap <= 4.5, `${what}: ${gap.toFixed(1)}px between the time and the tick`);
      assert.ok(r.icon.right <= m.list.right + 0.5, `${what}: the tick ends ${(r.icon.right - m.list.right).toFixed(1)}px past the conversation`);
    }
  }
  const gaps = m.rows.slice(1).map((r, i) => Math.round(r.row.top - m.rows[i].row.bottom));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1 && gaps[0] >= 12 && gaps[0] <= 16, `${how}: the messages stand ${gaps.join(', ')}px apart`);
  assert.equal(m.day.rules, 0, `${how}: the day has a rule beside it`);
  assert.ok(m.day.width <= 120 && Math.abs((m.day.left + m.day.right) / 2 - (m.list.left + m.list.right) / 2) <= 1, `${how}: the day's label is not a small one in the middle`);
}

async function aMessagesLinesStandOutsideItsBubble({ page, url, viewport }) {
  const open = async (p) => {
    await p.goto(`${url('space-day')}&tab=chat&node=rel`);
    await p.getByText('I pulled the memory graphs.', { exact: false }).waitFor();
    await settled(p);
  };
  await open(page);
  assertLines(await page.evaluate(measure), 'with a mouse');
  await assertReadsAsPainted(page, '[role="log"]', 'the conversation');
  if (viewport.width >= 500) return;
  const touch = await page.context().browser().newContext({ viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const p = await touch.newPage();
    await open(p);
    assert.ok(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), 'this context has no coarse pointer');
    const m = await p.evaluate(measure);
    assertLines(m, 'with a finger');
    for (const r of m.rows) if (r.tick !== null) assert.ok(r.tick.width >= 43.5 && r.tick.height >= 43.5, `the tick is ${Math.round(r.tick.width)}x${Math.round(r.tick.height)} under a finger`);
  } finally {
    await touch.close();
  }
}

export const BUBBLE_LINE_CHECKS = { aMessagesLinesStandOutsideItsBubble };
