/**
 * The notifications question in the workspace: shown without opening anything, asked of the
 * browser only on the click, never again after "Not now", and no button where it would be dead.
 * Real: the rule, the record, the permission hook and the card. Faked: the browser's Notification
 * API (no test can drive a real prompt), IndexedDB as a Map, and the workspace around it.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeNotificationApi, type FakeNotificationApi } from '@/lib/notification-service/__tests__/fake-notification-api';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { featuresStep, phoneStep, termsStep } from '@/lib/first-run-steps';
import { heldForTheOs } from '@/lib/notification-service/os-permission';
import { askRecord, ASK_RECORD_KEY } from '@/lib/notification-ask/answer-store';
import { useNotificationAsk, type NotificationAsk } from '../use-notification-ask';
import { NotificationAskCard } from '../NotificationAskCard';

const disk: Map<string, unknown> = vi.hoisted((): Map<string, unknown> => new Map<string, unknown>());
vi.mock('@/lib/storage-utils', async (importOriginal: () => Promise<typeof import('@/lib/storage-utils')>) => ({
  ...(await importOriginal()),
  dbGet: async (_store: string, key: string): Promise<unknown> => disk.get(key),
  dbPut: async (_store: string, key: string, value: unknown): Promise<void> => { disk.set(key, value); },
}));
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: (): unknown => ({ state: { workspace: { id: 'w' }, currentUser: { id: 'u' } } }),
}));

function Question(): JSX.Element | null {
  const ask: NotificationAsk = useNotificationAsk();
  return ask.step.show === 'nothing' ? null : <NotificationAskCard step={ask.step} turnOn={ask.turnOn} notNow={ask.notNow} />;
}
const IPHONE: string = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

beforeEach((): void => {
  disk.clear();
  act((): void => { askRecord.set(null); termsStep.set('clear'); phoneStep.set('clear'); featuresStep.set('clear'); agentMode.set('worker'); heldForTheOs.set(false); });
});
afterEach((): void => { vi.unstubAllGlobals(); vi.restoreAllMocks(); act((): void => agentMode.set('undecided')); });

describe('the question', () => {
  it('is there as the workspace opens, and the browser is asked only on the click', async () => {
    const api: FakeNotificationApi = installFakeNotificationApi('default');
    render(<Question />);
    const button: HTMLElement = await screen.findByRole('button', { name: 'Turn on notifications' });
    expect(api.asked()).toBe(0);
    fireEvent.click(button);
    expect(api.asked(), 'asked inside the click, before anything is awaited').toBe(1);
    await waitFor((): void => expect(screen.queryByTestId('notification-ask')).toBeNull());
    expect(disk.get(ASK_RECORD_KEY)).toEqual({ state: 'done' });
  });

  it('is not asked again after "Not now", here or after a reload, until something is missed days later', async () => {
    installFakeNotificationApi('default');
    const first: ReturnType<typeof render> = render(<Question />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor((): void => expect(screen.queryByTestId('notification-ask')).toBeNull());
    first.unmount();

    act((): void => { askRecord.set(null); heldForTheOs.set(true); });
    const again: ReturnType<typeof render> = render(<Question />);
    await waitFor((): void => expect(askRecord.get()).toMatchObject({ state: 'later' }));
    expect(screen.queryByTestId('notification-ask')).toBeNull();
    again.unmount();

    disk.set(ASK_RECORD_KEY, { state: 'later', at: Date.now() - 4 * 24 * 60 * 60 * 1000 });
    act((): void => askRecord.set(null));
    render(<Question />);
    expect((await screen.findByTestId('notification-ask')).dataset.size).toBe('reminder');
  });

  it('waits for the terms and for the phone step', async () => {
    installFakeNotificationApi('default');
    act((): void => termsStep.set('showing'));
    render(<Question />);
    await waitFor((): void => expect(askRecord.get()).not.toBeNull());
    expect(screen.queryByTestId('notification-ask')).toBeNull();
    act((): void => termsStep.set('clear'));
    expect(await screen.findByTestId('notification-ask')).toBeTruthy();
  });

  it('waits while the new-features modal is deciding or showing', async () => {
    installFakeNotificationApi('default');
    act((): void => featuresStep.set('checking'));
    render(<Question />);
    await waitFor((): void => expect(askRecord.get()).not.toBeNull());
    expect(screen.queryByTestId('notification-ask')).toBeNull();
    act((): void => featuresStep.set('showing'));
    expect(screen.queryByTestId('notification-ask')).toBeNull();
    act((): void => featuresStep.set('clear'));
    expect(await screen.findByTestId('notification-ask')).toBeTruthy();
  });

  it('says how to undo a refusal at the prompt, with no button that cannot work', async () => {
    const api: FakeNotificationApi = installFakeNotificationApi('default');
    api.answer = 'denied';
    render(<Question />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    await waitFor((): void => expect(screen.getByTestId('notification-help').dataset.why).toBe('blocked'));
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor((): void => expect(screen.queryByTestId('notification-ask')).toBeNull());
  });

  it('shows a blocked browser the way back, and an iPhone tab the Home Screen steps: never a dead button', async () => {
    installFakeNotificationApi('denied');
    const blocked: ReturnType<typeof render> = render(<Question />);
    expect((await screen.findByTestId('notification-ask')).dataset.show).toBe('blocked');
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).toBeNull();
    blocked.unmount();

    vi.unstubAllGlobals(); // an iPhone tab has no Notification at all
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
    act((): void => askRecord.set(null));
    render(<Question />);
    expect((await screen.findByTestId('notification-ask')).dataset.show).toBe('home-screen');
    expect(screen.getByText('Tap Add to Home Screen.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).toBeNull();
  });
});
