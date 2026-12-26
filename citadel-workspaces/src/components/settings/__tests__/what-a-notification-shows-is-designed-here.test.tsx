/**
 * The notification designer (WakeDisplaySection) on the real display core and the core's own
 * IndexedDB store: what it saves is what the worker reads, under the server and account a wake
 * names, and its preview is what the worker would show. IndexedDB is the one stand-in (jsdom has
 * none): memory-indexeddb.ts, behind the core's real store.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { coreOf, type RenderedWake, type WakeDisplayCore, type WakePreviewNotice, type WakeRules, type WakeRulesStore } from '@/lib/push/wake-display';
import { withSender } from '@/lib/push/wake-rules-edit';
import { memoryIndexedDB } from '@/lib/push/__tests__/memory-indexeddb';
import { wakeDisplayScope } from '@/lib/push/__tests__/wake-display-real';
import type { WakeDisplayIO } from '../useWakeDisplayRules';
import type { WakePerson } from '../WakeSenderRules';
import { WakeDisplaySection, WEB_LIMIT_NOTE } from '../WakeDisplaySection';

const core: WakeDisplayCore = coreOf(wakeDisplayScope());
const SERVER: string = 'acme.example';
const ACCOUNT: string = 'bob';
const KEY: string = `${SERVER}\n${ACCOUNT}`;
const PEOPLE: WakePerson[] = [{ id: 'alice', name: 'Alice Liddell' }, { id: 'carol', name: 'Carol' }];

/** `refusals`: how many writes the store refuses before it keeps one. */
function world(kept?: unknown, refusals: number = 0): { io: WakeDisplayIO; stored: Map<string, unknown> } {
  let refusing: number = refusals;
  const stored: Map<string, unknown> = new Map(kept === undefined ? [] : [[KEY, kept]]);
  const io: WakeDisplayIO = {
    core: async (): Promise<WakeDisplayCore> => core,
    store: (c: WakeDisplayCore): WakeRulesStore => {
      const real: WakeRulesStore = c.indexedDbStore(memoryIndexedDB(new Map([['citadel-wake-display', stored]])) as IDBFactory);
      // A store that refuses writes, as a full or blocked IndexedDB does.
      return {
        get: real.get,
        put: async (server: string, account: string, rules: WakeRules): Promise<unknown> => {
          if (refusing > 0) { refusing -= 1; throw new Error('QuotaExceededError'); }
          return real.put(server, account, rules);
        },
      };
    },
  };
  return { io, stored };
}

const show = (io: WakeDisplayIO): void => { render(<WakeDisplaySection io={io} server={SERVER} account={ACCOUNT} people={PEOPLE} />); };
const ready = (): Promise<HTMLElement> => screen.findByTestId('wake-kind-Basic-details');
const preview = (): [string, string] => [screen.getByTestId('wake-preview-title').textContent ?? '', screen.getByTestId('wake-preview-body').textContent ?? ''];
/** What the worker shows for a wake from `sender` of `kind` with what is stored now. */
const workerShows = (stored: Map<string, unknown>, kind: WakePreviewNotice['kind'], sender: string = 'alice'): [string, string] => {
  const r: RenderedWake = core.render({ kind, sender, senderName: PEOPLE.find((p) => p.id === sender)?.name ?? sender, account: ACCOUNT, server: SERVER }, stored.get(KEY) ?? null);
  return [r.title, r.body];
};

describe('the notification designer', () => {
  it('starts from the owner\'s default, says what the web cannot show, and previews it', async () => {
    const { io } = world();
    show(io);
    expect(await ready()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('wake-display-web-note')).toHaveTextContent(WEB_LIMIT_NOTE);
    expect(screen.getByTestId('wake-kind-Basic-sender')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('wake-kind-Basic-header')).toHaveAttribute('aria-checked', 'false');
    expect(preview()).toEqual(['Alice Liddell', 'Sent you a notification']);
    fireEvent.change(screen.getByTestId('wake-preview-kind'), { target: { value: 'Call' } });
    expect(preview()).toEqual(['Alice Liddell', 'Is calling you']);
    expect(screen.getByTestId('wake-preview-lasting')).toBeInTheDocument();
  });

  it('saves each change under the wake\'s server and account, and previews what the worker then shows', async () => {
    const { io, stored } = world();
    show(io);
    fireEvent.click(await ready());
    await waitFor(() => expect((stored.get(KEY) as WakeRules | undefined)?.kinds.Basic.details).toBe(false));
    expect(preview()).toEqual(['Citadel Workspaces', 'Something new is waiting']);
    expect(workerShows(stored, 'Basic')).toEqual(preview());

    fireEvent.change(screen.getByTestId('wake-preview-kind'), { target: { value: 'Persistent' } });
    fireEvent.click(screen.getByTestId('wake-kind-Persistent-header'));
    await waitFor(() => expect((stored.get(KEY) as WakeRules).kinds.Persistent.show.header).toBe(true));
    expect(preview()).toEqual(['Alice Liddell', 'Needs your attention — bob · acme.example']);
    expect(workerShows(stored, 'Persistent')).toEqual(preview());
  });

  it('gives a person their own rule: muted, allowed past their kind, or their own choice', async () => {
    const { io, stored } = world();
    show(io);
    await ready();
    fireEvent.change(screen.getByTestId('wake-sender-pick'), { target: { value: 'alice' } });
    fireEvent.click(screen.getByTestId('wake-sender-add'));
    await waitFor(() => expect((stored.get(KEY) as WakeRules).senders.alice).toEqual({ mode: 'mute', show: null }));
    expect(preview()).toEqual(['Citadel Workspaces', 'Something new is waiting']);
    expect(workerShows(stored, 'Basic', 'carol')).toEqual(['Carol', 'Sent you a notification']);

    fireEvent.click(screen.getByTestId('wake-kind-Basic-details'));
    fireEvent.change(screen.getByTestId('wake-sender-alice-mode'), { target: { value: 'allow' } });
    await waitFor(() => expect((stored.get(KEY) as WakeRules).senders.alice.mode).toBe('allow'));
    expect(preview()).toEqual(['Alice Liddell', 'Sent you a notification']);
    expect(workerShows(stored, 'Basic', 'carol')).toEqual(['Citadel Workspaces', 'Something new is waiting']);

    fireEvent.click(screen.getByTestId('wake-sender-alice-own'));
    fireEvent.click(screen.getByTestId('wake-sender-alice-sender'));
    await waitFor(() => expect((stored.get(KEY) as WakeRules).senders.alice.show).toEqual({ sender: false, type: true, header: false }));
    expect(preview()).toEqual(['Citadel Workspaces', 'Sent you a notification']);
    expect(workerShows(stored, 'Basic')).toEqual(preview());

    fireEvent.click(within(screen.getByTestId('wake-sender-alice')).getByRole('button', { name: /Remove the rule/ }));
    await waitFor(() => expect((stored.get(KEY) as WakeRules).senders).toEqual({}));
  });

  it('says when what is kept cannot be read, previews what the worker shows then, and saves over it', async () => {
    const { io, stored } = world({ version: 9 });
    show(io);
    await ready();
    expect(screen.getByTestId('recovery-push.display-unreadable')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('recovery-push.display-unreadable')).getByRole('button', { name: 'Fix it' }));
    expect(screen.getByTestId('wake-display-reset')).toHaveFocus();
    expect(preview()).toEqual(['Citadel Workspaces', 'Something new is waiting']);
    expect(workerShows(stored, 'Basic')).toEqual(preview());
    fireEvent.click(screen.getByTestId('wake-display-reset'));
    await waitFor(() => expect(core.isRules(stored.get(KEY))).toBe(true));
    expect(screen.queryByTestId('recovery-push.display-unreadable')).toBeNull();
    expect(preview()).toEqual(['Alice Liddell', 'Sent you a notification']);
  });

  it('puts the rules back and says so when a change is not saved, and saves it on Try again', async () => {
    const { io, stored } = world(undefined, 1);
    show(io);
    fireEvent.click(await ready());
    const notice: HTMLElement = await screen.findByTestId('recovery-push.display-not-saved');
    expect(notice).toHaveTextContent('The change was not saved: QuotaExceededError');
    expect(screen.getByTestId('wake-kind-Basic-details')).toHaveAttribute('aria-checked', 'true');
    expect(preview()).toEqual(['Alice Liddell', 'Sent you a notification']);
    expect(stored.has(KEY)).toBe(false);

    fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect((stored.get(KEY) as WakeRules | undefined)?.kinds.Basic.details).toBe(false));
    expect(screen.queryByTestId('recovery-push.display-not-saved')).toBeNull();
    expect(preview()).toEqual(['Citadel Workspaces', 'Something new is waiting']);
  });

  it('refuses a person past the most the worker reads', async () => {
    let full: WakeRules = core.DEFAULT_RULES;
    for (let i: number = 0; i < core.MAX_SENDERS; i += 1) full = withSender(full, `p${i}`, { mode: 'mute', show: null }, core.MAX_SENDERS);
    const { io, stored } = world(full);
    show(io);
    await ready();
    fireEvent.change(screen.getByTestId('wake-sender-pick'), { target: { value: 'carol' } });
    fireEvent.click(screen.getByTestId('wake-sender-add'));
    const notice: HTMLElement = await screen.findByTestId('recovery-push.display-too-many');
    expect(notice).toHaveTextContent(`At most ${core.MAX_SENDERS} people`);
    expect(stored.get(KEY)).toBe(full);
    fireEvent.click(within(notice).getByRole('button', { name: 'Fix it' }));
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Remove the rule for /);
  });
});
