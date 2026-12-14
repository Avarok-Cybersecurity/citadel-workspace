/**
 * The devices and paths check-mobile-onboarding.mjs drives: each a Playwright device, what is
 * different about it (installed, inside another app), where it starts, and the onboarding step
 * it must reach. The user agents are the same real strings the unit tests use
 * (src/lib/mobile-onboarding/__tests__/user-agents.ts); a UA added there belongs here too.
 */
import { devices } from 'playwright';
import { dismissConnectionFailure } from './preview-world.mjs';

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

/** What an onboarding screen's audit covers: the screen, not the page behind it. */
const ONBOARDING_SCOPE = '[data-testid="mobile-onboarding"]';
const step = (page) => page.getByTestId('mobile-onboarding').getAttribute('data-step', { timeout: 20_000 });

/**
 * Past onboarding, at the account form the invite opened: `account:<server it names>`. The form
 * is the app's own join wizard, reached only once onboarding has an agent to run (the phone's
 * in-page one); without it the phone stops on `agent-unavailable` instead.
 */
async function account(page) {
  const server = await page.getByTestId('server-address-input').inputValue({ timeout: 20_000 });
  const onboarding = await page.getByTestId('mobile-onboarding').count();
  return onboarding === 0 ? `account:${server}` : `account under onboarding:${server}`;
}

/**
 * Every path. `run(page, h)` drives it and returns what it reached; `expect` is what it must
 * reach. `h` holds the shared helpers (step, record).
 */
export const PATHS = [
  { name: 'iPhone Safari, invite, not installed', ...IPHONE, start: INVITE_PATH, run: async (page, h) => {
    const at = await step(page);
    h.record('iPhone: the invite is shown for the installed app', (await page.getByTestId('install-invite').textContent()).includes(INVITE_SERVER));
    await h.audit(page, 'iPhone install', ONBOARDING_SCOPE);
    await page.getByTestId('install-continue-in-browser').click();
    // Carrying on in the browser leads to the account step: the in-page agent runs it.
    return `${at} -> ${await account(page)}`;
  }, expect: `install -> account:${INVITE_SERVER}` },

  // The landing page's last row (Manage Accounts, Settings, Safari's install steps, the agent chip)
  // did not wrap: on an iPhone the steps took a 55px column five lines tall and the chip ran off the right.
  { name: 'iPhone Safari, no invite, carries on to the landing page', ...IPHONE, start: '/', run: async (page, h) => {
    const at = await step(page);
    await page.getByTestId('install-continue-in-browser').click();
    const row = page.getByTestId('manage-accounts-button').locator('xpath=..');
    await row.getByText('To install:').waitFor({ timeout: 20_000 });
    const m = await row.evaluate((el) => ({
      off: [...el.children].map((c) => c.getBoundingClientRect()).filter((b) => b.width > 0 && (b.left < -1 || b.right > innerWidth + 1)).map((b) => `${Math.round(b.left)}..${Math.round(b.right)}`),
      hint: Math.round([...el.children].find((c) => c.textContent.includes('To install:')).getBoundingClientRect().width),
    }));
    h.record('iPhone landing: the last row stays on the screen', m.off.length === 0, m.off.join(' | '));
    h.record('iPhone landing: the install steps get a readable line', m.hint >= 200, `${m.hint}px wide`);
    return `${at} -> landing`;
  }, expect: 'install -> landing' },

  // The manifest's start_url is "/" (iOS 16.4+ opens it), so the invite on Safari's URL does not reach
  // the installed app: the path above. An older iOS opens the page that was added instead; then the
  // invite is on the URL and the paste step is not needed.
  { name: 'iPhone, installed, launched at the page that was added', ...IPHONE, installed: true, start: INVITE_PATH, run: async (page) => account(page),
    expect: `account:${INVITE_SERVER}` },

  { name: 'iPhone, installed, first launch', ...IPHONE, installed: true, start: '/', run: async (page, h) => {
    const at = await step(page);
    await h.audit(page, 'iPhone invite hand-off', ONBOARDING_SCOPE);
    await page.getByTestId('handoff-field').fill('two words');
    await page.getByTestId('handoff-submit').click();
    const field = page.getByTestId('handoff-field');
    h.record('iPhone: a hand-off that is not an invite is refused, at the field',
      (await field.getAttribute('aria-invalid')) === 'true'
      && (await page.getByTestId('handoff-problem').textContent()).includes('not an invite')
      && (await field.evaluate((el) => el === document.activeElement)));
    // The refusal is text on the page: in the dark theme --destructive measured 3.73:1 here.
    await h.audit(page, 'iPhone invite hand-off, refused', ONBOARDING_SCOPE);
    await page.getByTestId('handoff-field').fill(`Join us: https://elsewhere.example${INVITE_PATH}&password=x`);
    await page.getByTestId('handoff-submit').click();
    return `${at} -> ${await account(page)}`;
  }, expect: `invite-handoff -> account:${INVITE_SERVER}` },

  { name: 'Pixel Chrome, not installed', ...PIXEL, start: '/', run: async (page, h) => {
    const before = await page.getByTestId('install-why').getAttribute('data-method', { timeout: 20_000 });
    await h.audit(page, 'Pixel install from the menu', ONBOARDING_SCOPE);
    await page.evaluate(offerInstallPrompt);
    await page.getByRole('button', { name: 'Install app' }).waitFor({ timeout: 10_000 });
    const after = await page.getByTestId('install-why').getAttribute('data-method');
    await h.audit(page, 'Pixel install prompt', ONBOARDING_SCOPE);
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
    await h.audit(page, 'Pixel installed, open the app', ONBOARDING_SCOPE);
    return at;
  }, expect: 'open-installed-app' },

  { name: 'Pixel, installed after seeing the invite in Chrome', ...PIXEL, start: INVITE_PATH, run: async (page, h, context) => {
    const at = await step(page);
    await context.addInitScript(standaloneInit, false);
    await page.goto(h.origin('/'));
    // Storage is shared on Android, so the invite is already known: no hand-off step.
    return `${at} -> ${await account(page)}`;
  }, expect: `install -> account:${INVITE_SERVER}` },

  ...[['Instagram on iPhone', IPHONE, UA.instagramIos, 'instagram'], ['Facebook on Android', PIXEL, UA.facebookAndroid, 'facebook'],
    ['LinkedIn on iPhone', IPHONE, UA.linkedinIos, 'linkedin'], ['Gmail on iPhone', IPHONE, UA.gmailIos, 'webview']]
    .map(([name, base, userAgent, app]) => ({ name, ...base, userAgent, start: INVITE_PATH, run: async (page, h) => {
      const at = await step(page);
      const seen = await page.getByTestId('open-in-browser-app').getAttribute('data-app');
      if (base === PIXEL) h.record(`${name}: Open in Chrome reopens this page`, (await page.getByTestId('open-in-chrome').getAttribute('href')).startsWith(`intent://${new URL(h.origin('/')).host}/?join=1`));
      await h.audit(page, name, ONBOARDING_SCOPE);
      return `${at}:${seen}`;
    }, expect: `open-in-browser:${app}` })),

  { name: 'an unrecognised browser', ...PIXEL, userAgent: 'curl/8.4.0', start: '/', run: async (page, h) => {
    const at = await step(page);
    await h.audit(page, 'unsupported platform', ONBOARDING_SCOPE);
    return at;
  }, expect: 'unsupported-platform' },

  { name: 'a desktop browser (unchanged)', ...DESKTOP, start: '/?onboarding=0', run: async (page, h) => {
    await page.getByTestId('sign-in-button').waitFor({ timeout: 20_000 });
    // With no agent the page says so over the landing; the landing is what is measured.
    await dismissConnectionFailure(page);
    await h.audit(page, 'desktop landing', 'main');
    return (await page.getByTestId('mobile-onboarding').count()) === 0 ? 'landing' : 'onboarding';
  }, expect: 'landing' },
];
