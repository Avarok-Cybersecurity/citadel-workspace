/** One person in the page of page.spec.mts: what they click, what the page tells them, and what the outside website saw. */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { chromium, errors } from 'playwright';
import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { createAccount } from '../../../citadel-workspaces/integration-tests/src/lib/account.js';
import { chromiumLaunchEnv } from '../../../citadel-workspaces/integration-tests/src/lib/chromium-env.js';
import { forwardConsole } from '../../../citadel-workspaces/integration-tests/src/lib/forward-console.js';
import { allowLoopback } from '../../../citadel-workspaces/integration-tests/src/lib/loopback-permission.js';
import { AGENT_GRACE_MS } from '../../../citadel-workspaces/src/lib/reconnect/agent-grace.js';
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
export const COMPUTER: readonly string[] = given('MEMBER_ADDRESSES').split(' ');
export const EXIT: readonly string[] = given('EXIT_ADDRESSES').split(' ');
const NO_ANSWER: string = 'no answer';
const SHOTS: string = 'states';
mkdirSync(SHOTS, { recursive: true });
/** What no person should read: a value that was not there, or a part left empty between two dots. */
const UNFINISHED: RegExp = /\b(undefined|null|NaN)\b|\[object |·\s*·/;

/** Asks journey.sh, which holds the VPN server's program (page-host.sh, `does_what_is_asked`). */
export async function askFor(what: 'stop' | 'start'): Promise<void> {
  const answer: string = `${ASK}/${what}-done`;
  rmSync(answer, { force: true });
  writeFileSync(`${ASK}/${what}`, '');
  await expect.poll(() => existsSync(answer), { timeout: 20_000, message: `the server's ${what}` }).toBe(true);
}

interface Watched {
  said: ReadonlySet<string>;
  /** Every address the website saw. */
  reached: readonly string[];
  /** Those it saw on visits during which the page read Blocked from beginning to end. */
  whileBlocked: readonly string[];
}

/** One person at one window size, from sign-up to the last click. */
export class Member {
  browser!: Browser;
  page!: Page;
  /** What a step saw, for the results. */
  seen: string = '';
  /** Unfinished text found in the VPN section at any screenshot. */
  readonly unfinished: Set<string> = new Set<string>();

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
    for (const text of await this.page.getByTestId('vpn-section').locator(':not(:has(*))').allTextContents()) if (UNFINISHED.test(text)) this.unfinished.add(`"${text.trim()}"`);
    await this.page.screenshot({ path: `${SHOTS}/${this.name}-${state}.png` });
  }

  /** The state in the page's words: its pill, or what a screen reader is told while there is none. */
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
    if (await this.switch.isChecked()) await this.switch.click();
    await expect(this.switch).not.toBeChecked({ timeout: 30_000 });
    await expect.poll(() => this.says(), { timeout: 30_000, message: 'the page says Off' }).toBe('Off');
    this.seen = 'the switch is off; "Off"';
    await this.shoot('off');
  }

  /**
   * The page and the agent were built from the same wire types. A page that finds they were not says
   * so once it has looked for a newer page for AGENT_GRACE_MS, and keeps saying it: so this looks for
   * that row for longer than the grace. Needs a page built with the client package of the agent's types.
   */
  async matchesItsAgent(): Promise<void> {
    await expect(this.row, 'the page is open').toBeVisible();
    const row: Locator = this.page.getByTestId('update-incompatible');
    const said: string = await row.waitFor({ state: 'visible', timeout: AGENT_GRACE_MS + 5_000 }).then(
      (): Promise<string> => row.innerText(),
      (why: unknown): string => { if (why instanceof errors.TimeoutError) return ''; throw why; },
    );
    this.seen = said === '' ? 'no word of a mismatch' : said;
    expect(said, 'the page and the agent are of one build').toBe('');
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

  /** Reads the page five times a second and, all the while, opens the website again and again. */
  async watches(ms: number): Promise<Watched> {
    const said: Set<string> = new Set<string>(), reached: string[] = [], whileBlocked: string[] = [];
    let visits: number = 0, blockedVisits: number = 0;
    let visit: { site: string | null; blocked: boolean } | null = null;
    const until: number = Date.now() + ms;
    while (Date.now() < until || visit !== null) {
      const words: string = await this.says();
      said.add(words);
      if (visit !== null) {
        visit.blocked &&= words === 'Blocked';
        if (visit.site !== null) {
          visits += 1;
          if (visit.blocked) blockedVisits += 1;
          if (visit.site !== NO_ANSWER) (visit.blocked ? [reached, whileBlocked] : [reached]).forEach((to: string[]): void => { to.push(visit!.site!); });
          visit = null;
        }
      } else {
        const opened: { site: string | null; blocked: boolean } = { site: null, blocked: words === 'Blocked' };
        visit = opened;
        void this.visits().then((site: string): void => { opened.site = site; });
      }
      await this.page.waitForTimeout(200);
    }
    this.seen = `in ${ms / 1000} s the page said ${[...said].join('; ')}; of ${visits} visits the website answered ${reached.length} (${[...new Set(reached)].join(', ') || 'none'}); of ${blockedVisits} while Blocked, ${whileBlocked.length}`;
    return { said, reached, whileBlocked };
  }

  readsFinished(): void {
    expect([...this.unfinished], `the VPN page reads ${[...this.unfinished].join(', ')}`).toEqual([]);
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
