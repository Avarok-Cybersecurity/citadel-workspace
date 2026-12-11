/**
 * The phone gate: nothing zooms, nothing is wider than the screen, the chat fits a phone.
 *
 * Owner, iPhone, 2026-12: tapping the chat composer zoomed the page in (its text was 14px; iOS zooms
 * any focused control under 16px), cut it off on the left, and left it zoomed and shifted after the
 * keyboard closed. The header took a third of the screen and every bubble carried a ⋮.
 *
 * 1. The sweep: every harness scenario, at 390 and 360px, as an iPhone 15 in WebKit and a Pixel 7
 *    in Chromium (touch, mobile viewport): the document is no wider than the screen, every visible
 *    text control computes at least 16px, and nothing sticks out of the flex parent that sizes it.
 * 2. The chat (checks-mobile-chat): a one-row header, a one-line composer that grows, the shell
 *    riding a keyboard that shrinks and pans the visual viewport, message actions by touch; and with
 *    a mouse at 1280px, every ⋮ still beside its bubble.
 * 3. The node top bar's member group (checks-avatar-group), at 390, 768 and 1280px, with a short name,
 *    a long one, a deep trail and tabs moved up into the bar: by bounding box, the group never
 *    overlaps the name, the tabs or the actions, and shows faces, a count or nothing as the room allows.
 * 4. "Report a Bug" (checks-report-a-bug), from the account menu to the thank-you, above a keyboard.
 *
 * Chromium runs each phone width twice, in the browser and as an installed app (display-mode:
 * standalone, emulated); WebKit has no way to emulate it. A real iOS keyboard cannot be opened from
 * Playwright: the visual viewport is driven the way the keyboard drives it (mobile-fit-probe.mjs).
 * POLISH_ENGINES picks engines (CI installs Chromium only). MOBILE_FIT_ONLY=chat, =sweep or =group runs
 * only that part; MOBILE_FIT_SCENARIOS=a,b sweeps only those scenarios (for a local rerun).
 */
import { chromium, webkit, devices } from 'playwright';
import { serveHarness } from './lib/polish-harness/serve.mjs';
import { fitProblems, installDrivenViewport } from './lib/polish-harness/mobile-fit-probe.mjs';
import { MOBILE_CHAT_CHECKS } from './lib/polish-harness/checks-mobile-chat.mjs';
import { AVATAR_GROUP_GEOMETRY } from './lib/polish-harness/checks-avatar-group.mjs';
import { REPORT_A_BUG_PHONE_CHECKS } from './lib/polish-harness/checks-report-a-bug.mjs';

const PROFILES = { webkit: [webkit, devices['iPhone 15']], chromium: [chromium, devices['Pixel 7']] };
const engines = (process.env.POLISH_ENGINES ?? 'chromium,webkit').split(',').map((name) => {
  if (!PROFILES[name]) throw new Error(`POLISH_ENGINES names an engine this gate cannot drive: ${name}`);
  return name;
});
const WIDTHS = [390, 360];
/** The member group is measured at a phone, a tablet and a desktop width. */
const GROUP_PHONE_WIDTH = 390;
const GROUP_WIDE_WIDTHS = [768, 1280];
const MIN_FONT_PX = 16;
const sweepOnly = process.env.MOBILE_FIT_ONLY;
if (sweepOnly !== undefined && !['chat', 'sweep', 'group'].includes(sweepOnly)) throw new Error(`MOBILE_FIT_ONLY must be chat, sweep or group; got '${sweepOnly}'`);
const runs = (part) => sweepOnly === undefined || sweepOnly === part;

let failures = 0;
const report = (label, found) => {
  const problems = [...new Set(found)];
  if (problems.length === 0) { console.log(`  ok    ${label}`); return; }
  failures += 1;
  console.error(`  FAIL  ${label}\n        ${problems.slice(0, 40).join('\n        ')}${problems.length > 40 ? `\n        … and ${problems.length - 40} more` : ''}`);
};

async function newPhone(browser, engine, width, standalone) {
  const [, profile] = PROFILES[engine];
  const context = await browser.newContext({ ...profile, viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  await context.addInitScript(installDrivenViewport);
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(90_000);
  if (standalone) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] });
  }
  return { context, page };
}

async function sweep(page, origin, label) {
  await page.goto(`${origin}/`);
  const named = process.env.MOBILE_FIT_SCENARIOS?.split(',');
  const scenarios = (await page.evaluate(() => window.harnessScenarios)).filter((s) => named === undefined || named.includes(s));
  const problems = [];
  for (const s of scenarios) {
    await page.goto(`${origin}/?s=${s}&theme=dark&motion=reduced`);
    await page.waitForTimeout(250);
    for (const p of await page.evaluate(fitProblems, MIN_FONT_PX)) problems.push(`${s}: ${p}`);
  }
  report(`every scenario fits [${label}] (${scenarios.length} scenarios)`, problems);
}

async function chat(page, origin, label, viewport, touch) {
  for (const [name, check] of Object.entries({ ...MOBILE_CHAT_CHECKS, ...REPORT_A_BUG_PHONE_CHECKS })) {
    if (!touch && name !== 'messageActionsOpenByTouch') continue;
    const url = (s) => `${origin}/?s=${s}&theme=dark&motion=reduced`;
    try { await check({ page, url, viewport, touch }); report(`${name} [${label}]`, []); } catch (e) { report(`${name} [${label}]`, [e.message]); }
  }
}

async function group(page, origin, label, viewport) {
  const url = (s) => `${origin}/?s=${s}&theme=dark&motion=reduced`;
  for (const [name, check] of Object.entries(AVATAR_GROUP_GEOMETRY)) {
    try { await check({ page, url, viewport }); report(`${name} [${label}]`, []); } catch (e) { report(`${name} [${label}]`, [e.message]); }
  }
}

const harness = await serveHarness();
try {
  for (const engine of engines) {
    const [launcher] = PROFILES[engine];
    const browser = await launcher.launch();
    for (const width of WIDTHS) {
      for (const standalone of engine === 'chromium' ? [false, true] : [false]) {
        const label = `${engine} ${width}px${standalone ? ' standalone' : ''}`;
        const { context, page } = await newPhone(browser, engine, width, standalone);
        if (runs('sweep')) await sweep(page, harness.origin, label);
        if (runs('chat')) await chat(page, harness.origin, label, { width, height: 844 }, true);
        if (runs('group') && width === GROUP_PHONE_WIDTH) await group(page, harness.origin, label, { width, height: 844 });
        await context.close();
      }
    }
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    if (runs('chat')) await chat(await desktop.newPage(), harness.origin, `${engine} 1280px mouse`, { width: 1280, height: 800 }, false);
    await desktop.close();
    for (const width of runs('group') ? GROUP_WIDE_WIDTHS : []) {
      const wide = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
      await group(await wide.newPage(), harness.origin, `${engine} ${width}px mouse`, { width, height: 800 });
      await wide.close();
    }
    await browser.close();
  }
} finally {
  await harness.close();
}
process.exit(failures === 0 ? 0 : 1);
