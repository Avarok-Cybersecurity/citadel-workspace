/**
 * Who leads, in real tabs of one browser (check-ui-sweep-geometry.mjs): two tabs opened
 * at the same moment never both lead, not for a millisecond, and a new tab never leads beside one that does. The leader opens the one connection to the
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

/**
 * Right after an update the leader can be a tab of the release before, which takes no lock at all: a new tab that
 * counted the locks would think itself alone. Whatever a tab reads there, it follows a leader it can hear.
 */
async function aNewTabNeverLeadsBesideALocklessLeader({ page, url, viewport }) {
  if (viewport.width < 1024) return;
  const context = await page.context().browser().newContext();
  try {
    const old = await context.newPage();
    await old.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
    await old.goto(url('tab-election'));
    await old.waitForFunction(() => window.__led?.some((e) => e.leads), undefined, { timeout: 8000 });
    for (let i = 1; i <= 3; i += 1) {
      const fresh = await context.newPage();
      await fresh.goto(url('tab-election'));
      await fresh.waitForTimeout(SETTLED_MS);
      const [o, f] = await Promise.all([old, fresh].map(history));
      assert.ok(f.started > 0, 'the new tab did not start, so this proves nothing');
      assert.deepEqual(spans(f), [], `new tab ${i} led beside the old one: ${JSON.stringify([o, f])}`);
      assert.ok(o.led.at(-1).leads, `the old tab stopped leading: ${JSON.stringify([o, f])}`);
      await fresh.close();
    }
  } finally { await context.close(); }
}

export const TAB_ELECTION_CHECKS = { twoTabsOpenedTogetherNeverBothLead, aNewTabNeverLeadsBesideALocklessLeader };
