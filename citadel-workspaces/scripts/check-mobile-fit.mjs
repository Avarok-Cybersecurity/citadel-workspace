/**
 * The phone gate: nothing zooms, nothing is wider than the screen, the chat fits a phone.
 *
 * Owner, iPhone, 2026-12: tapping the chat composer zoomed the page in (its text was 14px; iOS zooms
 * any focused control under 16px), cut it off on the left, and left it zoomed and shifted after the
 * keyboard closed. The header took a third of the screen and every bubble carried a ⋮.
 *
 * 1. The sweep: every harness scenario, at 390 and 360px, as an iPhone 15 in WebKit and a Pixel 7
 *    in Chromium (touch, mobile viewport): the document is no wider than the screen, every visible
 *    text control computes at least 16px, nothing sticks out of the flex parent that sizes it, and a
 *    dialog someone types in stays above the keyboard.
 * 2. The chat (checks-mobile-chat): a one-row header, a one-line composer that grows, the shell
 *    riding a keyboard that shrinks and pans the visual viewport, message actions by touch; and with
 *    a mouse at 1280px, every ⋮ still beside its bubble.
 * 3. The node top bar's member group (checks-avatar-group), at 390, 768 and 1280px, with a short name,
 *    a long one and a deep trail: by bounding box, the group never
 *    overlaps the name, the tabs or the actions, and shows faces, a count or nothing as the room allows.
 * 4. The node's name beside its tabs (checks-node-bar), at 390, 360, 768, 1280 and 1920px, light and dark:
 *    the tabs move up into the bar only where the name keeps its room, and the composer rides the keyboard.
 * 5. "Report a Bug" (checks-report-a-bug), from the account menu to the thank-you, above a keyboard.
 * 6. Typing (checks-typing-first): with the keyboard up the conversation comes first, rows give way in
 *    order as height shrinks and return exactly; nothing gives way for another field or with a mouse.
 * 7. A ringing call (checks-incoming-call): Accept and Decline in view above a keyboard, without one, and
 *    with the phone on its side.
 *
 * Chromium runs each phone width twice, in the browser and as an installed app (display-mode:
 * standalone, emulated); WebKit has no way to emulate it. A real iOS keyboard cannot be opened from
 * Playwright: the visual viewport is driven the way the keyboard drives it (mobile-fit-probe.mjs).
 * POLISH_ENGINES picks engines (CI installs Chromium only). MOBILE_FIT_ONLY=chat, =sweep, =group or
 * =bar runs only that part; UI_SWEEP_SHARD one of the parts CI splits it into (lib/polish-harness/gate-shard.mjs);
 * MOBILE_FIT_SCENARIOS=a,b sweeps only those scenarios (for a local rerun).
 */
import { chromium, webkit, devices } from 'playwright';
import { serveHarness } from './lib/polish-harness/serve.mjs';
import { dialogProblems, fitProblems, installDrivenViewport } from './lib/polish-harness/mobile-fit-probe.mjs';
import { MOBILE_CHAT_CHECKS } from './lib/polish-harness/checks-mobile-chat.mjs';
import { aRingingCallCanBeAnswered } from './lib/polish-harness/checks-incoming-call.mjs';
import { AVATAR_GROUP_GEOMETRY } from './lib/polish-harness/checks-avatar-group.mjs';
import { NODE_BAR_CHECKS } from './lib/polish-harness/checks-node-bar.mjs';
import { REPORT_A_BUG_PHONE_CHECKS } from './lib/polish-harness/checks-report-a-bug.mjs';
import { gateShard } from './lib/polish-harness/gate-shard.mjs';
import { QUIET_MS, failQuiet, watchQuiet } from './lib/quiet-limit.mjs';
import { TYPING_MOUSE_CHECKS, TYPING_PHONE_CHECKS } from './lib/polish-harness/checks-typing-first.mjs';
import { headingsLeadThroughAPage } from './lib/polish-harness/checks-headings.mjs';
import { aFingerReachesEverySwitch, aMenuTallerThanTheScreenScrolls, aMenusEntriesAreTouchTargets, aTabletSearchIsATouchTarget } from './lib/polish-harness/checks-tap-reach.mjs';

const PROFILES = { webkit: [webkit, devices['iPhone 15']], chromium: [chromium, devices['Pixel 7']] };
const engines = (process.env.POLISH_ENGINES ?? 'chromium,webkit').split(',').map((name) => {
  if (!PROFILES[name]) throw new Error(`POLISH_ENGINES names an engine this gate cannot drive: ${name}`);
  return name;
});
const WIDTHS = [390, 360];
/** The member group is measured at a phone, a tablet and a desktop width. */
const GROUP_PHONE_WIDTH = 390;
const GROUP_WIDE_WIDTHS = [768, 1280];
/** The tabs beside the name also where the bar has room for them all. */
const BAR_WIDE_WIDTHS = [...GROUP_WIDE_WIDTHS, 1920];
const MIN_FONT_PX = 16;
/** What a 340px keyboard leaves of the 844px page, panned as iOS pans it: [height, top]. */
const ABOVE_THE_KEYBOARD = [504, 300];
const sweepOnly = process.env.MOBILE_FIT_ONLY;
if (sweepOnly !== undefined && !['chat', 'sweep', 'group', 'bar'].includes(sweepOnly)) throw new Error(`MOBILE_FIT_ONLY must be chat, sweep, group or bar; got '${sweepOnly}'`);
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

/** Fits every scenario; `heard` hears each, since together they take minutes. */
async function sweep(page, origin, heard) {
  await page.goto(`${origin}/`);
  const named = process.env.MOBILE_FIT_SCENARIOS?.split(',');
  const scenarios = (await page.evaluate(() => window.harnessScenarios)).filter((s) => named === undefined || named.includes(s));
  const problems = [];
  for (const s of scenarios) {
    heard(s);
    await page.goto(`${origin}/?s=${s}&theme=dark&motion=reduced`);
    await page.waitForTimeout(250);
    for (const p of [...await page.evaluate(fitProblems, MIN_FONT_PX), ...await page.evaluate(dialogProblems, ABOVE_THE_KEYBOARD)]) problems.push(`${s}: ${p}`);
  }
  return { problems, note: ` (${scenarios.length} scenarios)` };
}

/** Named checks as this gate's: `{ label, run(page, origin, heard) }`. */
const asChecks = (checks, label, theme, input) => Object.entries(checks).map(([name, check]) => ({
  label: `${name} [${label}]`,
  run: async (page, origin) => {
    try { await check({ page, url: (s) => `${origin}/?s=${s}&theme=${theme}&motion=reduced`, ...input }); return { problems: [] }; } catch (e) { return { problems: [e.message] }; }
  },
}));

const chat = (label, viewport, touch) => {
  const withAFinger = { aRingingCallCanBeAnswered, aFingerReachesEverySwitch, aMenuTallerThanTheScreenScrolls, aMenusEntriesAreTouchTargets, headingsLeadThroughAPage, aTabletSearchIsATouchTarget, ...MOBILE_CHAT_CHECKS, ...REPORT_A_BUG_PHONE_CHECKS, ...TYPING_PHONE_CHECKS };
  const withAMouse = { aReadChatReopensOnItsLastMessage: MOBILE_CHAT_CHECKS.aReadChatReopensOnItsLastMessage, messageActionsOpenByTouch: MOBILE_CHAT_CHECKS.messageActionsOpenByTouch, ...TYPING_MOUSE_CHECKS };
  return asChecks(touch ? withAFinger : withAMouse, label, 'dark', { viewport, touch });
};
const group = (label, viewport) => asChecks(AVATAR_GROUP_GEOMETRY, label, 'dark', { viewport });
const bar = (label, viewport) => ['light', 'dark'].flatMap((theme) => asChecks(NODE_BAR_CHECKS, `${label} ${theme}`, theme, { viewport }));

/** Each device this engine stands in for, and what is measured on it: `{ open(browser), checks }`. */
function devicesOf(engine) {
  const found = [];
  for (const width of WIDTHS) {
    for (const standalone of engine === 'chromium' ? [false, true] : [false]) {
      const label = `${engine} ${width}px${standalone ? ' standalone' : ''}`;
      const viewport = { width, height: 844 };
      found.push({ open: (browser) => newPhone(browser, engine, width, standalone), checks: [
        ...(runs('sweep') ? [{ label: `every scenario fits [${label}]`, run: sweep }] : []),
        ...(runs('chat') ? chat(label, viewport, true) : []),
        ...(runs('group') && width === GROUP_PHONE_WIDTH ? group(label, viewport) : []),
        ...(runs('bar') ? bar(label, viewport) : []),
      ] });
    }
  }
  const mouse = (width, checks) => found.push({ checks, open: async (browser) => {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
    return { context, page: await context.newPage() };
  } });
  if (runs('chat')) mouse(1280, chat(`${engine} 1280px mouse`, { width: 1280, height: 800 }, false));
  for (const width of BAR_WIDE_WIDTHS) {
    const label = `${engine} ${width}px mouse`;
    if (runs('group') && GROUP_WIDE_WIDTHS.includes(width)) mouse(width, group(label, { width, height: 800 }));
    if (runs('bar')) mouse(width, bar(label, { width, height: 800 }));
  }
  return found;
}

const plan = engines.map((engine) => [engine, devicesOf(engine)]);
const labels = plan.flatMap(([, those]) => those.flatMap(({ checks }) => checks.map((c) => c.label)));
const shard = gateShard({ gate: 'phone-fit', names: labels, labels });
const quiet = watchQuiet({ limitMs: QUIET_MS, onQuiet: failQuiet });
quiet.heard('the harness build');
const harness = await serveHarness();
try {
  for (const [engine, those] of plan) {
    for (const { open, checks } of those) {
      const mine = checks.filter((c) => shard.mine.has(c.label));
      if (mine.length === 0) continue;
      // A browser per device: WebKit stops answering at about the 64th page one browser makes (run-checks.mjs).
      const browser = await PROFILES[engine][0].launch();
      for (const { label, run } of mine) {
        quiet.heard(label);
        const started = Date.now();
        // A page of its own, so nothing a check leaves reaches the next: the shards change who follows whom.
        const { context, page } = await open(browser);
        const { problems, note = '' } = await run(page, harness.origin, (at) => quiet.heard(`${label}: ${at}`));
        await context.close();
        report(`${label}${note}`, problems);
        shard.ran(label, Date.now() - started);
      }
      await browser.close();
    }
  }
  quiet.heard('closing the harness');
} finally {
  await harness.close();
  quiet.stop();
}
shard.record();
process.exit(failures === 0 ? 0 : 1);
