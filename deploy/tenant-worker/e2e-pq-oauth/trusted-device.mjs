/**
 * Context B, the trusted device: a separate browser context with the real app open on the UI host
 * (https://work.avarok.net, served by the same `wrangler dev`), where a person joins the workspace
 * through the app's own sign-up, its in-page agent holding the account, and later approves the
 * pop-up's pairing code from Settings -> Security -> Add a device, as anyone would. A normal add,
 * never a handover.
 */
import { HOST, UI_HOST } from "./stack.mjs";

// Test bounds (PCND): registration is Argon2 and a WebSocket round trip on a loaded machine.
const STEP_MS = 90_000;

/** Exactly one of `choices` (locators) becomes visible; resolves its index. */
async function first(choices, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const [i, choice] of choices.entries()) if (await choice.isVisible()) return i;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`none of ${choices.length} expected screens appeared within ${timeout} ms`);
}

/** Joins the workspace on HOST as `member` through the app's sign-up; resolves the open page. */
export async function joinThroughTheApp(context, member) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`https://${UI_HOST}/`, { waitUntil: "commit" });
  await page.getByTestId("create-account-button").click({ timeout: STEP_MS });
  await page.getByTestId("onboarding-intent-member").click({ timeout: STEP_MS });
  await page.getByRole("textbox", { name: "Workspace address" }).fill(HOST);
  await page.getByTestId("wizard-next").click();
  const profile = page.getByRole("textbox", { name: "Full name" });
  if ((await first([profile, page.getByText("Security settings", { exact: true })], STEP_MS)) === 1) {
    await page.getByTestId("wizard-next").click();
  }
  await profile.fill(member.username);
  await page.getByRole("textbox", { name: "Username" }).fill(member.username);
  await page.getByRole("textbox", { name: "Profile password", exact: true }).fill(member.password);
  await page.getByRole("textbox", { name: "Confirm profile password" }).fill(member.password);
  await page.getByTestId("join-submit").click();
  // What follows Join on the hosted app: the Terms to accept, then an offer of a security key
  // (declined: the account's password is what this test signs in with), then signed in.
  const terms = page.getByTestId("terms-acceptance-modal");
  const keyOffer = page.getByTestId("add-security-key-skip");
  const rejected = page.locator('[data-sonner-toast][data-type="error"]').first();
  const signedIn = page.locator('[data-sidebar="group-label"], [data-testid="workspace-switcher"]').or(page.getByText("Signed in", { exact: true })).first();
  for (;;) {
    const screen = await first([terms, keyOffer, rejected, signedIn], STEP_MS);
    if (screen === 0) {
      await terms.getByTestId("terms-agree").click();
      await terms.getByTestId("terms-accept").click();
      await terms.waitFor({ state: "detached", timeout: STEP_MS });
    } else if (screen === 1) {
      await keyOffer.click();
      await keyOffer.waitFor({ state: "detached", timeout: STEP_MS });
    } else if (screen === 2) {
      throw new Error(`joining ${HOST} as ${member.username} was refused: ${await rejected.innerText()}`);
    } else break;
  }
  return { page, errors };
}

const devices = (page) => page.getByTestId("account-device");

export async function openDevices(page) {
  await page.goto(`https://${UI_HOST}/settings/security`, { waitUntil: "commit" });
  const list = page.getByTestId("account-devices");
  const keyOffer = page.getByTestId("add-security-key-skip");
  if ((await first([list, keyOffer], STEP_MS)) === 1) {
    await keyOffer.click();
    await list.waitFor({ timeout: STEP_MS });
  }
}

/** The labels Settings -> Security lists for the account's other devices. */
export async function deviceLabels(page) {
  await openDevices(page);
  return devices(page).locator("p.font-medium").allInnerTexts();
}

/**
 * Add a device, paste `code` as text; resolves `{shortCode, confirm}` where `confirm()` answers
 * "Match" and resolves once the dialog says the device was approved.
 */
export async function approvePairing(page, code) {
  await openDevices(page);
  await page.getByTestId("add-device").click();
  const dialog = page.getByTestId("add-device-dialog");
  // With no camera (headless) the dialog opens the paste field itself; with one, it is a toggle away.
  const paste = dialog.getByTestId("pairing-paste");
  const toggle = dialog.getByTestId("pairing-paste-toggle");
  await dialog.locator('[data-testid="pairing-camera"]:not([data-decoder="starting"])').waitFor({ state: "attached", timeout: STEP_MS });
  if ((await first([paste, toggle], STEP_MS)) === 1) await toggle.click();
  await paste.fill(code);
  await dialog.getByTestId("pairing-paste-submit").click();
  const short = dialog.getByTestId("pairing-short-code");
  await short.waitFor({ timeout: STEP_MS });
  return {
    shortCode: (await short.innerText()).replace(/\s+/g, ""),
    dialogText: (await dialog.innerText()).replace(/\s+/g, " "),
    confirm: async () => {
      await dialog.getByTestId("pairing-codes-match").click();
      await dialog.getByTestId("pairing-approved").waitFor({ timeout: STEP_MS });
    },
  };
}
