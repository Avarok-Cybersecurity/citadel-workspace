/**
 * A saved file's dialog, measured (scenarios-saved-file.jsx): where no Citadel App opens the file,
 * Open is reached from the keyboard, is a 44px target on screen, and asks the agent to open that
 * file; a program offers Reveal in folder instead; where an app opens it there is no Open and the
 * agent is asked nothing; a refusal is a sentence; axe finds nothing serious.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

const MIN_TARGET = 44;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const show = (b) => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;
const onScreen = (b, v) => b.x >= -0.5 && b.y >= -0.5 && b.x + b.width <= v.width + 0.5 && b.y + b.height <= v.height + 0.5;
const asked = (page) => page.evaluate(() => window.savedFileAsked);

async function open(page, url, scenario) {
  await page.goto(url(scenario));
  await page.getByRole('dialog').waitFor({ state: 'visible' });
  await settled(page);
}

async function axeClean(page, label) {
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target}`);
  assert.deepEqual(serious, [], `axe, ${label}`);
}

async function target(page, name, viewport) {
  const button = page.getByRole('button', { name, exact: true });
  await button.waitFor({ state: 'visible' });
  const box = await button.boundingBox();
  assert.ok(box.height >= MIN_TARGET && onScreen(box, viewport), `${name} is ${show(box)}: under ${MIN_TARGET}px or off screen`);
  return button;
}

/**
 * Walk the dialog's controls from where focus starts until Open has it; Enter presses it. Each
 * engine's every-control key (WebKit, like Safari, Tabs between fields only; Alt+Tab is its
 * every-control traversal), forwards and then backwards: the dialog's focus trap wraps only an
 * unmodified Tab, so WebKit's walk stops at an end instead of wrapping.
 */
async function pressByKeyboard(page, button) {
  const tab = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
  const focused = () => button.evaluate((el) => el === document.activeElement);
  for (const key of [tab, `Shift+${tab}`]) {
    for (let i = 0; i < 6 && !(await focused()); i += 1) await page.keyboard.press(key);
  }
  assert.ok(await button.evaluate((el) => el === document.activeElement), 'Open is not reached with Tab');
  await page.keyboard.press('Enter');
}

async function openWithoutApp({ page, url, viewport }) {
  await open(page, url, 'saved-file-open');
  const button = await target(page, 'Open', viewport);
  assert.equal(await page.getByRole('button', { name: 'Copy file path' }).count(), 1, 'copying the path is gone');
  await axeClean(page, 'with Open offered');
  await pressByKeyboard(page, button);
  await page.getByText("Opened with your computer's app.").waitFor({ state: 'visible' });
  assert.deepEqual(await asked(page), ['Inspect Site-survey-north-depot.pdf', 'Open Site-survey-north-depot.pdf']);
}

async function revealProgram({ page, url, viewport }) {
  await open(page, url, 'saved-file-reveal');
  const button = await target(page, 'Reveal in folder', viewport);
  assert.equal(await page.getByRole('button', { name: 'Open', exact: true }).count(), 0, 'a program is offered Open');
  await button.click();
  await page.getByText('Shown in its folder.').waitFor({ state: 'visible' });
  assert.deepEqual(await asked(page), ['Inspect Installer.dmg', 'Reveal Installer.dmg']);
}

async function appKeepsItsPath({ page, url }) {
  await open(page, url, 'saved-file-app');
  assert.equal(await page.getByTestId('saved-file-actions').count(), 0, 'a file Citadel Docs opens is offered Open');
  assert.equal(await page.getByRole('button', { name: 'Copy file path' }).count(), 1, 'copying the path is gone');
  assert.deepEqual(await asked(page), [], 'the agent was asked about a file an app opens');
}

async function refusalIsASentence({ page, url }) {
  await open(page, url, 'saved-file-refused');
  const notice = page.getByTestId('saved-file-problem');
  await notice.waitFor({ state: 'visible' });
  assert.match(await notice.textContent(), /no longer on this computer/);
  assert.equal(await page.getByRole('button', { name: 'Open', exact: true }).count(), 0, 'Open is offered for a file that is gone');
  await axeClean(page, 'with a refusal');
}

async function phoneHandsOff({ page, url, viewport }) {
  await open(page, url, 'saved-file-phone');
  await target(page, 'Open', viewport);
  assert.deepEqual(await asked(page), [], 'a phone asked an agent it does not have');
  assert.equal(await page.getByText(/^Kept in this browser\./).count(), 1, 'where the file is kept is not said');
  assert.equal(await page.getByRole('button', { name: 'Copy file path' }).count(), 0, 'a path nobody can open is offered');
}

export const SAVED_FILE_CHECKS = {
  savedFileOpenWithoutApp: openWithoutApp,
  savedFileRevealProgram: revealProgram,
  savedFileAppKeepsItsPath: appKeepsItsPath,
  savedFileRefusalIsASentence: refusalIsASentence,
  savedFilePhoneHandsOff: phoneHandsOff,
};
