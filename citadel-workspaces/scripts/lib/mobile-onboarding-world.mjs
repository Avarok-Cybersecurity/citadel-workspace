/**
 * The devices and paths check-mobile-onboarding.mjs drives: each a Playwright device, what is
 * different about it (installed, inside another app), where it starts, and the onboarding step
 * it must reach. The user agents are the same real strings the unit tests use
 * (src/lib/mobile-onboarding/__tests__/user-agents.ts); a UA added there belongs here too.
 */
import { devices } from 'playwright';

export const INVITE_SERVER = 'acme.example.test';
export const INVITE_PATH = `/?join=1&server=${INVITE_SERVER}`;

const UA = {
  instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 325.0.0.35.91 (iPhone15,2; iOS 17_4; en_US; en; scale=3.00; 1179x2556; 584216468)',
  facebookAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/123.0.6312.40 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/455.0.0.44.88;]',
  linkedinIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.1430',
  gmailIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
};

export const IPHONE = { engine: 'webkit', device: devices['iPhone 13'] };
export const PIXEL = { engine: 'chromium', device: devices['Pixel 7'] };
const DESKTOP = { engine: 'chromium', device: devices['Desktop Chrome'] };

/**
 * Installed, as the page sees it: `display-mode: standalone` matches (Chromium, and iOS 16.4+),
 * and on iOS `navigator.standalone` is true. Playwright cannot emulate the display mode, so the
 * query is answered here, before any app script runs.
 */
export function standaloneInit(ios) {
  const realMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = (query) => (/display-mode:\s*standalone/.test(query)
    ? { matches: true, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }
    : realMatchMedia(query));
  if (ios) Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true });
}

/** A `beforeinstallprompt` as Chromium fires it once the app qualifies; headless never does. */
export function offerInstallPrompt() {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.assign(event, { platforms: ['web'], prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }) });
  window.dispatchEvent(event);
}

const step = (page) => page.getByTestId('mobile-onboarding').getAttribute('data-step', { timeout: 20_000 });

/**
 * Every path. `run(page, h)` drives it and returns what it reached; `expect` is what it must
 * reach. `h` holds the shared helpers (step, record).
 */
export const PATHS = [
  { name: 'iPhone Safari, invite, not installed', ...IPHONE, start: INVITE_PATH, run: async (page, h) => {
    const at = await step(page);
    h.record('iPhone: the invite is shown for the installed app', (await page.getByTestId('install-invite').textContent()).includes(INVITE_SERVER));
    await h.audit(page, 'iPhone install');
    await page.getByTestId('install-continue-in-browser').click();
    // Carrying on in the browser leads to the account step, which needs the agent. This build
    // ships no in-page agent, so a phone stops here, named; the account step itself, with the
    // invite opening the join wizard, is covered by MobileOnboardingHost's unit test.
    const next = await page.locator('[data-testid="mobile-onboarding"]:not([data-step="install"])').getAttribute('data-step', { timeout: 20_000 });
    return `${at} -> ${next}`;
  }, expect: 'install -> agent-unavailable' },

  // The manifest's start_url is "/" (iOS 16.4+ opens it), so the invite on Safari's URL does not reach
  // the installed app: the path above. An older iOS opens the page that was added instead; then the
  // invite is on the URL and the paste step is not needed.
  { name: 'iPhone, installed, launched at the page that was added', ...IPHONE, installed: true, start: INVITE_PATH, run: async (page) => step(page),
    expect: 'agent-unavailable' },

  { name: 'iPhone, installed, first launch', ...IPHONE, installed: true, start: '/', run: async (page, h) => {
    const at = await step(page);
    await h.audit(page, 'iPhone invite hand-off');
    await page.getByTestId('handoff-field').fill('two words');
    await page.getByTestId('handoff-submit').click();
    const field = page.getByTestId('handoff-field');
    h.record('iPhone: a hand-off that is not an invite is refused, at the field',
      (await field.getAttribute('aria-invalid')) === 'true'
      && (await page.getByTestId('handoff-problem').textContent()).includes('not an invite')
      && (await field.evaluate((el) => el === document.activeElement)));
    await page.getByTestId('handoff-field').fill(`Join us: https://elsewhere.example${INVITE_PATH}&password=x`);
    await page.getByTestId('handoff-submit').click();
    // This build ships no in-page agent, so an installed phone stops here, named. When the
    // agent lane lands this becomes 'account' and the expectation below moves with it.
    const next = await page.locator('[data-testid="mobile-onboarding"]:not([data-step="invite-handoff"])').getAttribute('data-step', { timeout: 20_000 });
    await h.audit(page, 'iPhone agent unavailable');
    return `${at} -> ${next}`;
  }, expect: 'invite-handoff -> agent-unavailable' },

  { name: 'Pixel Chrome, not installed', ...PIXEL, start: '/', run: async (page, h) => {
    const before = await page.getByTestId('install-why').getAttribute('data-method', { timeout: 20_000 });
    await h.audit(page, 'Pixel install from the menu');
    await page.evaluate(offerInstallPrompt);
    await page.getByRole('button', { name: 'Install app' }).waitFor({ timeout: 10_000 });
    const after = await page.getByTestId('install-why').getAttribute('data-method');
    await h.audit(page, 'Pixel install prompt');
    return `${await step(page)}:${before} -> ${after}`;
  }, expect: 'install:browser-menu -> browser-prompt' },

  { name: 'Pixel Chrome, installs from the prompt', ...PIXEL, start: INVITE_PATH, run: async (page, h) => {
    await page.getByTestId('install-why').waitFor({ timeout: 20_000 });
    await page.evaluate(offerInstallPrompt);
    await page.getByRole('button', { name: 'Install app' }).click({ timeout: 10_000 });
    // Chromium fires `appinstalled` once the app is on the home screen; headless never installs.
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    const at = await step(page);
    h.record('Pixel: after installing, the invite goes with the app', (await page.getByTestId('open-installed-app-body').getAttribute('data-invite')) === 'carried');
    await h.audit(page, 'Pixel installed, open the app');
    return at;
  }, expect: 'open-installed-app' },

  { name: 'Pixel, installed after seeing the invite in Chrome', ...PIXEL, start: INVITE_PATH, run: async (page, h, context) => {
    const at = await step(page);
    await context.addInitScript(standaloneInit, false);
    await page.goto(h.origin('/'));
    // Storage is shared on Android, so the invite is already known: no hand-off step.
    return `${at} -> ${await step(page)}`;
  }, expect: 'install -> agent-unavailable' },

  ...[['Instagram on iPhone', IPHONE, UA.instagramIos, 'instagram'], ['Facebook on Android', PIXEL, UA.facebookAndroid, 'facebook'],
    ['LinkedIn on iPhone', IPHONE, UA.linkedinIos, 'linkedin'], ['Gmail on iPhone', IPHONE, UA.gmailIos, 'webview']]
    .map(([name, base, userAgent, app]) => ({ name, ...base, userAgent, start: INVITE_PATH, run: async (page, h) => {
      const at = await step(page);
      const seen = await page.getByTestId('open-in-browser-app').getAttribute('data-app');
      if (base === PIXEL) h.record(`${name}: Open in Chrome reopens this page`, (await page.getByTestId('open-in-chrome').getAttribute('href')).startsWith(`intent://${new URL(h.origin('/')).host}/?join=1`));
      await h.audit(page, name);
      return `${at}:${seen}`;
    }, expect: `open-in-browser:${app}` })),

  { name: 'an unrecognised browser', ...PIXEL, userAgent: 'curl/8.4.0', start: '/', run: async (page, h) => {
    const at = await step(page);
    await h.audit(page, 'unsupported platform');
    return at;
  }, expect: 'unsupported-platform' },

  { name: 'a desktop browser (unchanged)', ...DESKTOP, start: '/?onboarding=0', run: async (page) => {
    await page.getByTestId('sign-in-button').waitFor({ timeout: 20_000 });
    return (await page.getByTestId('mobile-onboarding').count()) === 0 ? 'landing' : 'onboarding';
  }, expect: 'landing' },
];
