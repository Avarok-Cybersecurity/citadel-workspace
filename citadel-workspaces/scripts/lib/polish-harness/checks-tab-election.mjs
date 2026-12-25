/**
 * Who leads, in real tabs of one browser (check-ui-sweep-geometry.mjs): the only tab leads at once, and two tabs
 * opened at the same moment never both lead, not for a millisecond. The leader opens the one connection to the
 * agent, so two of them are two connections claiming the same sessions.
 */
import assert from 'node:assert/strict';

const SETTLED_MS = 4000; // past the election's own 2.5 s wait
/** How long after the first tab the second starts: together, and inside the first one's own look around. */
const APART_MS = [0, 0, 0, 2, 5, 10, 25];

const tab = async (context, url, at) => {
  const page = await context.newPage();
  await page.goto(`${url('tab-election')}&at=${at}`);
  return page;
};
const history = (page) => page.evaluate(() => ({ started: window.__startedAt, led: window.__led, now: Date.now() }));
/** The spans in which a tab led, from its history. */
const spans = ({ led, now }) => led.flatMap((e, i) => (e.leads ? [[e.at, led[i + 1]?.at ?? now]] : []));

async function aLoneTabLeadsAtOnce({ page, url, viewport }) {
  if (viewport.width < 1024) return; // nothing here depends on the width
  await page.goto(url('tab-election'));
  await page.waitForFunction(() => window.__led?.some((e) => e.leads), undefined, { timeout: 5000 });
  const h = await history(page);
  const waited = h.led.find((e) => e.leads).at - h.started;
  assert.ok(waited < 1000, `the only tab waited ${waited}ms before it led`);
}

async function twoTabsOpenedTogetherNeverBothLead({ page, url, viewport }) {
  if (viewport.width < 1024) return;
  for (const [i, apart] of APART_MS.entries()) {
    const round = `${i + 1} (${apart}ms apart)`;
    const context = await page.context().browser().newContext();
    try {
      const at = Date.now() + 3000;
      const tabs = await Promise.all([tab(context, url, at), tab(context, url, at + apart)]);
      await tabs[0].waitForTimeout(at - Date.now() + SETTLED_MS);
      const [a, b] = await Promise.all(tabs.map(history));
      assert.ok(Math.abs(a.started - b.started) < apart + 50, `round ${round}: the tabs started ${Math.abs(a.started - b.started)}ms apart, so this proves nothing`);
      const both = spans(a).flatMap(([s, e]) => spans(b).map(([s2, e2]) => Math.min(e, e2) - Math.max(s, s2))).filter((ms) => ms >= 0);
      assert.deepEqual(both, [], `round ${round}: both tabs led at once for ${both.join(', ')}ms: ${JSON.stringify([a, b])}`);
      assert.equal([a, b].filter((h) => h.led.at(-1)?.leads).length, 1, `round ${round}: not one leader: ${JSON.stringify([a, b])}`);
    } finally { await context.close(); }
  }
}

export const TAB_ELECTION_CHECKS = { aLoneTabLeadsAtOnce, twoTabsOpenedTogetherNeverBothLead };
