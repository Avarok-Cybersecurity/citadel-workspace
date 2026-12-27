/**
 * A person turns the VPN on in the page, as built, with the installed agent behind it (journey.sh
 * --page). Everything the member does is a click, a choice in a list or typing; no request is sent
 * by script. What the outside website saw is read off its own page, opened in another tab.
 *
 * Each width is an account of its own, because the agreement is asked once per account. The last
 * part is the control: with the server stopped before the switch is pressed, the page never says
 * Connected.
 *
 * Off is the switch and the sentence a screen reader hears ("VPN: Off"): the page draws no pill for it.
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { createAccount } from '../../../citadel-workspaces/integration-tests/src/lib/account.js';
import { chromiumLaunchEnv } from '../../../citadel-workspaces/integration-tests/src/lib/chromium-env.js';
import { forwardConsole } from '../../../citadel-workspaces/integration-tests/src/lib/forward-console.js';
import { allowLoopback } from '../../../citadel-workspaces/integration-tests/src/lib/loopback-permission.js';
import { describeScreen } from '../../../citadel-workspaces/integration-tests/src/lib/screen-state.js';
import { openSettings } from '../../../citadel-workspaces/integration-tests/src/lib/settings-page.js';
import { openContext } from '../../../citadel-workspaces/integration-tests/src/lib/test-context.js';

function given(name: string): string {
  const value: string | undefined = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is set by journey.sh --page`);
  return value;
}

const PAGE_URL: string = given('PAGE_URL');
const SITE: string = given('SITE');
const EXIT_LABEL: string = given('EXIT_LABEL');
const ASK: string = given('ASK');
const COMPUTER: readonly string[] = given('MEMBER_ADDRESSES').split(' ');
const EXIT: readonly string[] = given('EXIT_ADDRESSES').split(' ');
const NO_ANSWER: string = 'no answer';
const SHOTS: string = 'states';
mkdirSync(SHOTS, { recursive: true });

/** One person at one window size, from sign-up to the last click. */
class Member {
  browser!: Browser;
  page!: Page;
  /** What a step saw, for the results. */
  seen: string = '';

  constructor(readonly name: string, readonly width: number, readonly height: number) {}

  async opens(): Promise<void> {
    this.browser = await chromium.launch({
      env: chromiumLaunchEnv(process.env),
      args: ['--disable-dev-shm-usage', `--ignore-certificate-errors-spki-list=${given('PAGE_KEY')}`],
    });
    const context = await openContext(this.browser, { viewport: { width: this.width, height: this.height } });
    await allowLoopback(this.browser, PAGE_URL);
    this.page = await context.newPage();
    forwardConsole(this.page, this.name);
  }

  get row(): Locator { return this.page.getByTestId('vpn-switch-row'); }
  get switch(): Locator { return this.row.getByRole('switch'); }
  get servers(): Locator { return this.page.getByTestId('vpn-server-row').getByRole('combobox'); }

  async shoot(state: string): Promise<void> {
    await this.page.screenshot({ path: `${SHOTS}/${this.name}-${state}.png` });
  }

  /** The state in the page's words: its pill, or what a screen reader is told where there is none. */
  async says(): Promise<string> {
    // Both in one look: a pill can go between two.
    return this.row.evaluate((row: Element): string => (row.querySelector('[data-testid="vpn-pill"]') ?? row.querySelector('[role="status"]'))?.textContent?.trim() ?? 'nothing');
  }

  async signsUp(): Promise<void> {
    const server: string = given('SERVER');
    expect(await createAccount(this.page, this.name, { server, password: randomBytes(12).toString('hex') }), 'the account was made and its workspace opened').toBe(true);
    await this.shoot('signed-in');
  }

  async seesTheServer(): Promise<void> {
    await openSettings(this.page, 'vpn');
    const offered: Locator = this.servers.locator('option', { hasText: EXIT_LABEL });
    await expect(offered, 'the server is in "Handled by"').toHaveCount(1, { timeout: 120_000 });
    this.seen = (await offered.textContent() ?? '').trim();
    await this.servers.selectOption(await offered.getAttribute('value'));
    await expect(this.servers.locator('option:checked')).toHaveText(new RegExp(EXIT_LABEL));
    await expect(this.switch).toBeEnabled();
    await expect(this.switch).not.toBeChecked();
    await this.shoot('server-chosen');
  }

  /** Presses the switch, reads what is asked and agrees. */
  async agreesAndSwitchesOn(): Promise<void> {
    await this.switch.click();
    const asked: Locator = this.page.getByTestId('vpn-consent');
    await expect(asked).toBeVisible();
    this.seen = (await asked.getByRole('heading').innerText()).trim();
    await this.shoot('asked-to-agree');
    await asked.getByRole('button', { name: 'Turn VPN on' }).click();
    await expect(asked).toBeHidden();
  }

  async isConnected(): Promise<void> {
    await expect.poll(() => this.says(), { timeout: 120_000, message: 'the page says Connected' }).toBe('Connected');
    await expect(this.switch).toBeChecked();
    await this.shoot('connected');
  }

  async switchesOff(): Promise<void> {
    await this.switch.click();
    await expect(this.switch).not.toBeChecked({ timeout: 30_000 });
    await expect.poll(() => this.says(), { timeout: 30_000, message: 'the page says Off' }).toBe('VPN: Off');
    this.seen = 'the switch is off; "VPN: Off"';
    await this.shoot('off');
  }

  /** The address the outside website saw, read from its page in a tab of its own. */
  async visits(): Promise<string> {
    const tab: Page = await this.page.context().newPage();
    try {
      await tab.goto(SITE, { timeout: 15_000 });
      const said: string = (await tab.locator('body').innerText()).trim();
      this.seen = said;
      return said.replace(/^saw /, '').replace(/^::ffff:/, '');
    } catch (why: unknown) {
      this.seen = `${NO_ANSWER}: ${String(why).split('\n')[0]}`;
      return NO_ANSWER;
    } finally {
      await tab.close();
    }
  }

  /** Opened again when the browser says the network changed under it, as a person would. */
  async isSeenAs(addresses: readonly string[], state: string): Promise<void> {
    await expect.poll(async (): Promise<string> => (addresses.includes(await this.visits()) ? 'as expected' : this.seen), { timeout: 60_000, intervals: [1_000], message: `the website sees one of ${addresses.join(', ')}` }).toBe('as expected');
    const tab: Page = await this.page.context().newPage();
    await tab.goto(SITE, { timeout: 15_000 });
    await tab.screenshot({ path: `${SHOTS}/${this.name}-website-${state}.png` });
    expect(addresses).toContain((await tab.locator('body').innerText()).trim().replace(/^saw /, '').replace(/^::ffff:/, ''));
    await tab.close();
  }
}

function journey(who: Member, steps: () => void): void {
  test.describe.serial(`${who.name}, ${who.width} wide`, () => {
    test.beforeAll(async () => { await who.opens(); });
    test.beforeEach(() => { who.seen = ''; });
    test.afterEach(async ({}, info) => {
      const failed: boolean = info.status !== info.expectedStatus;
      if (failed) {
        await who.shoot(`failed-${info.title.replace(/[^a-z0-9]+/gi, '-')}`).catch((why: unknown): void => { console.log(`no screenshot: ${String(why)}`); });
        console.log(JSON.stringify(await describeScreen(who.page), null, 1));
      }
      const why: string = failed ? (info.error?.message ?? 'it failed').split('\n')[0] : who.seen;
      appendFileSync('results.tsv', `${who.width} wide: ${info.title}\t${failed ? 'fail' : 'pass'}\t${why.replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ')}\n`);
    });
    // One account's tunnel keeps the next account's switch from being used.
    test.afterAll(async () => {
      if (await who.switch.isChecked({ timeout: 5_000 }).catch((): boolean => false)) await who.switch.click().catch((why: unknown): void => { console.log(`left on: ${String(why)}`); });
      await who.browser.close();
    });
    steps();
  });
}

for (const who of [new Member('miadesktop', 1280, 800), new Member('miaphone', 390, 844)]) {
  journey(who, () => {
    test('signs up in the page', () => who.signsUp());
    test('without the VPN the website sees the computer itself', () => who.isSeenAs(COMPUTER, 'before'));
    test('Settings, VPN lists the server', () => who.seesTheServer());
    test('the switch asks for agreement, and "Turn VPN on" gives it', () => who.agreesAndSwitchesOn());
    test('the page reads Connected', () => who.isConnected());
    test('the website sees the VPN server', () => who.isSeenAs(EXIT, 'with-the-vpn'));
    test('the switch turns it off', () => who.switchesOff());
    test('the website sees the computer itself again', () => who.isSeenAs(COMPUTER, 'after'));
  });
}

const control: Member = new Member('miacontrol', 1280, 800);
journey(control, () => {
  test('control: signs up in the page', () => control.signsUp());
  test('control: Settings, VPN lists the server', () => control.seesTheServer());
  test('control: with the server stopped, the page never reads Connected', async () => {
    writeFileSync(`${ASK}/stop-the-server`, '');
    await expect.poll(() => existsSync(`${ASK}/the-server-has-stopped`), { timeout: 20_000, message: 'the server stopped' }).toBe(true);
    await control.agreesAndSwitchesOn();
    await expect(control.switch, 'the agent took the switch').toBeChecked();
    const said: Set<string> = new Set<string>();
    const until: number = Date.now() + 90_000;
    while (Date.now() < until) {
      said.add(await control.says());
      await control.page.waitForTimeout(200);
    }
    await control.shoot('server-stopped');
    const site: string = await control.visits();
    control.seen = `in 90 s the page said ${[...said].join('; ')}; the website saw ${site}`;
    expect([...said].filter((words: string): boolean => words.includes('Connected'))).toEqual([]);
    expect([...said].some((words: string): boolean => words !== 'VPN: Off'), 'it tried').toBe(true);
    expect(EXIT).not.toContain(site);
  });
  test('control: the switch turns it off', () => control.switchesOff());
  test('control: the website sees the computer itself', () => control.isSeenAs(COMPUTER, 'after'));
});
