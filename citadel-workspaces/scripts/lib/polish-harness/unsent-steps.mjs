/** What a person does in the chat of the unsent-message checks. */
export const TEXT = 'See you at the lock gate at five';
export const DRAFT = 'and bring the';
export const banner = (page) => page.getByTestId('deploy-banner');
export const composer = (page) => page.getByTestId('chat-composer').getByRole('textbox').first();
export const bubble = (page) => page.getByText(TEXT, { exact: true });

export async function open(page, url, scenario = 'notices-update') {
  await page.goto(url(scenario));
  await composer(page).waitFor({ state: 'visible' });
  await banner(page).waitFor({ state: 'visible' });
}

export async function send(page) {
  await composer(page).fill(TEXT);
  await page.getByRole('button', { name: 'Send message' }).click();
  await bubble(page).waitFor({ state: 'visible' });
}
