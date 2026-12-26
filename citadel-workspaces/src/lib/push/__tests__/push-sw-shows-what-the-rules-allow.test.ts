// @vitest-environment node
/**
 * T6 (docs/plans/wake-notifications-flow-and-tests.md §6): public/push-sw.js, the real file, shows
 * a member's verified wake as the recipient's display rules say (public/wake-seal/wake-display.js),
 * and never any message text. The title is the attested sender's name, a Call stays until dismissed
 * and marks the icon, a sender muted here shows only the generic text, and an unsigned or altered
 * notice shows only the generic text with nothing to open. A click opens the wake's account at its
 * link, in the open app window if there is one.
 */
import { describe, expect, it } from 'vitest';
import { appWindow, ORIGIN, registered, sealedPush, signed, worker, type FakeWindow, type FakeWorker, type Fired, type Shown } from './sw-harness';

// The fixture wake (citadel-wake-notice tests/fixture_notices): a Call from alice ("Alice
// Liddell") to bob on acme.example.
const WAKE: Uint8Array = signed('wake');
const GENERIC: Pick<Shown, 'title'> & { body: string } = { title: 'Citadel Workspaces', body: 'Something new is waiting' };
const RULES_KEY: string = 'acme.example\nbob';

async function shownFor(sw: FakeWorker, notice: Uint8Array): Promise<Shown> {
  await sw.fire('push', await sealedPush(await registered(sw), notice));
  return sw.shown[sw.shown.length - 1];
}

const show = (sender: boolean, type: boolean, header: boolean): { sender: boolean; type: boolean; header: boolean } => ({ sender, type, header });
function rules(over: { details?: boolean; senders?: Record<string, unknown> } = {}): unknown {
  const kind: { details: boolean; show: ReturnType<typeof show> } = { details: over.details ?? true, show: show(true, true, false) };
  return { version: 1, kinds: { Basic: kind, Persistent: kind, Call: kind }, senders: over.senders ?? {} };
}

describe("a member's verified wake", () => {
  it("names its attested sender and its kind by default, stays, and marks the app's icon", async () => {
    const sw: FakeWorker = worker();
    const shown: Shown = await shownFor(sw, WAKE);
    expect([shown.title, shown.options.body]).toEqual(['Alice Liddell', 'Is calling you']);
    expect(shown.options).toMatchObject({ tag: 'citadel-wake:alice', requireInteraction: true, renotify: true });
    expect(shown.options.data.open).toEqual({ account: 'bob', server: 'acme.example', token: 't'.repeat(43) });
    expect(sw.badges).toEqual([1]);
  });

  // Control: read no rules in push-sw.js (pass null to render) → the account line never shows.
  it('shows what the rules kept for its account say', async () => {
    const sw: FakeWorker = worker();
    sw.rules.set(RULES_KEY, { ...(rules() as object), kinds: { ...((rules() as { kinds: object }).kinds), Call: { details: true, show: show(false, true, true) } } });
    const shown: Shown = await shownFor(sw, WAKE);
    expect([shown.title, shown.options.body]).toEqual(['Citadel Workspaces', 'Is calling you — bob · acme.example']);
  });

  it('shows only the generic text for a sender muted here, or details turned off, and still opens its link', async () => {
    for (const kept of [rules({ senders: { alice: { mode: 'mute', show: null } } }), rules({ details: false })]) {
      const sw: FakeWorker = worker();
      sw.rules.set(RULES_KEY, kept);
      const shown: Shown = await shownFor(sw, WAKE);
      expect([shown.title, shown.options.body]).toEqual([GENERIC.title, GENERIC.body]);
      expect(shown.options.data.open).not.toBeNull();
    }
  });

  it('shows only the generic text for rules that are not a rule set', async () => {
    const sw: FakeWorker = worker();
    sw.rules.set(RULES_KEY, { version: 1, kinds: {}, senders: {} });
    const shown: Shown = await shownFor(sw, WAKE);
    expect([shown.title, shown.options.body]).toEqual([GENERIC.title, GENERIC.body]);
  });

  // Control: show nothing in push-sw.js's failure path (no showWake) → no notification at all.
  it.each(['unsigned', 'forged', 'otherDevice', 'expired'] as const)('shows only the generic text, with nothing to open, when %s', async (name: 'unsigned' | 'forged' | 'otherDevice' | 'expired') => {
    const sw: FakeWorker = worker();
    const shown: Shown = await shownFor(sw, signed(name));
    expect([shown.title, shown.options.body]).toEqual([GENERIC.title, GENERIC.body]);
    expect(shown.options.data).toEqual({ notice: null, open: null });
    expect(sw.badges).toEqual([]);
    expect(JSON.stringify(shown)).not.toMatch(/Alice|alice/);
  });
});

describe("clicking a member's wake", () => {
  const click = async (sw: FakeWorker): Promise<void> => {
    const shown: Shown = await shownFor(sw, WAKE);
    const event: Fired = { notification: { data: shown.options.data, close: (): void => undefined } };
    await sw.fire('notificationclick', event);
  };
  const LINK: string = `/?account=bob&server=acme.example&open=wake%3A${'t'.repeat(43)}`;

  it('moves the open app window to its account at its link, and clears the mark', async () => {
    const app: FakeWindow = appWindow(`${ORIGIN}/workspace`);
    const sw: FakeWorker = worker([app]);
    await click(sw);
    expect(app.navigated).toEqual([LINK]);
    expect(app.focused).toBe(1);
    expect(app.posted).toEqual([]);
    expect(sw.opened).toEqual([]);
    expect(sw.badges).toEqual([1, -1]);
  });

  it('opens the app there when no window is open', async () => {
    const sw: FakeWorker = worker();
    await click(sw);
    expect(sw.opened).toEqual([LINK]);
  });
});
