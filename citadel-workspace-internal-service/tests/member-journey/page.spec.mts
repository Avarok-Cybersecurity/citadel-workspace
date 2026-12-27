/**
 * A person turns the VPN on in the page, as built, with the installed agent behind it (journey.sh
 * --page). Everything the member does is a click, a choice in a list or typing; no request is sent
 * by script. What the outside website saw is read off its own page, opened in another tab.
 *
 * Each width is an account of its own, because the agreement is asked once per account. Two more
 * lose the server: one while connected, one before the first switch-on. In both, "Blocked" on the
 * page and an answer from the website never go together.
 *
 * Off is the switch and the word beside the title.
 */
import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { describeScreen } from '../../../citadel-workspaces/integration-tests/src/lib/screen-state.js';
import { askFor, COMPUTER, EXIT, Member } from './member.mjs';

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
    test('every text of the VPN page is finished', () => who.readsFinished());
  });
}

/** Connected, then the server stops: from there on nothing leaves by the computer's own address. */
const drop: Member = new Member('miadrop', 1280, 800);
journey(drop, () => {
  test('server lost: signs up in the page', () => drop.signsUp());
  test('server lost: Settings, VPN lists the server', () => drop.seesTheServer());
  test('server lost: "Turn VPN on"', () => drop.agreesAndSwitchesOn());
  test('server lost: the page reads Connected', () => drop.isConnected());
  test('server lost: the website sees the VPN server', () => drop.isSeenAs(EXIT, 'with-the-vpn'));
  test('server lost: the page reads Blocked and nothing reaches the website', async () => {
    await askFor('stop');
    const { said, reached, whileBlocked } = await drop.watches(90_000);
    await drop.shoot('server-lost');
    expect(whileBlocked, `the page read Blocked and the website was reached; ${drop.seen}`).toEqual([]);
    expect(reached.filter((site: string): boolean => !EXIT.includes(site)), `the website was reached past the VPN; ${drop.seen}`).toEqual([]);
    expect([...said], `the page never read Blocked; ${drop.seen}`).toContain('Blocked');
  });
  test('server lost: the switch turns it off', () => drop.switchesOff());
  test('server lost: the website sees the computer itself', () => drop.isSeenAs(COMPUTER, 'after'));
});

/** The server stops before the first switch-on: nothing is blocked yet (docs/plans/vpn/24, 24.1). */
const control: Member = new Member('miacontrol', 1280, 800);
journey(control, () => {
  test('control: signs up in the page', () => control.signsUp());
  test('control: Settings, VPN lists the server', async () => {
    await askFor('start');
    await control.seesTheServer();
  });
  test('control: with the server stopped, the page reads neither Connected nor Blocked, and says why', async () => {
    await askFor('stop');
    await control.agreesAndSwitchesOn();
    const { said, whileBlocked } = await control.watches(90_000);
    await control.shoot('server-stopped');
    const seen: string = control.seen;
    const why: string = (await control.row.getByTestId('vpn-sentence').allInnerTexts()).join(' ');
    const site: string = await control.visits();
    control.seen = `${seen}; at the end it says "${why}" and the website saw ${site}`;
    expect([...said].filter((words: string): boolean => words.includes('Connected')), `the page read Connected; ${control.seen}`).toEqual([]);
    expect(whileBlocked, `the page read Blocked and the website was reached; ${control.seen}`).toEqual([]);
    expect([...said], `the page read Blocked; ${control.seen}`).not.toContain('Blocked');
    expect(COMPUTER, `the computer lost its own connection; ${control.seen}`).toContain(site);
    expect(why, `the page gives no reason; ${control.seen}`).not.toBe('');
  });
  test('control: the switch turns it off', () => control.switchesOff());
  test('control: the website sees the computer itself', () => control.isSeenAs(COMPUTER, 'after'));
  test('control: the page and the agent match', () => control.matchesItsAgent());
});
