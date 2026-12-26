/**
 * check-app-page.mjs, the live-progress half: a project whose owner shows two checkouts
 * (`sw-mcp project show`), as the synchronized.work node sends it (fixtures/shown.json). The page
 * names each checkout and its last line, and when a count moves the page moves with it, without a
 * reload and without anyone touching it.
 */
import { record, settledRegions, until } from './probe.mjs';

/** Whether the tree names all of these; a session's name ends with its line. */
const drawsAll = (page, want) => until(page, (w) => {
  const got = [...document.querySelectorAll('[data-testid="app-region-overlay"] > *')].map((el) => el.getAttribute('aria-label'));
  return w.every((x) => got.some((g) => g?.endsWith(x)));
}, want);

export async function showsProgressLive(page, label, check, t) {
  const { project_name: name, lines_after_catch_up: before, lines_after_tail: after } = t.expected;
  const first = await drawsAll(page, [name, ...before]);
  const { settled, list } = await settledRegions(page);
  const missing = [name, ...before].filter((x) => !list.some((r) => r.label?.endsWith(x)));
  check(first && settled && missing.length === 0, `${label}: 8. a shown project names its board and each checkout's progress (${missing.length === 0 ? before.join('; ') : `missing ${JSON.stringify(missing)}`})`);

  const opens = (await record(page)).agent.opens.length;
  await page.evaluate(() => window.__page.playTail(1));
  const moved = await drawsAll(page, after);
  const now = (await settledRegions(page)).list.map((r) => r.label);
  const stale = before.filter((line) => !after.includes(line) && now.some((l) => l?.endsWith(line)));
  check(moved && stale.length === 0, `${label}: 8. a count that moves replaces the line on the open page (${after.filter((l) => !before.includes(l)).join('; ')}${stale.length ? `; still showing ${JSON.stringify(stale)}` : ''})`);
  const agent = (await record(page)).agent;
  check(agent.opens.length === opens && agent.mismatch === null, `${label}: 8. over the session it already had (${agent.opens.length} open)`);
}
