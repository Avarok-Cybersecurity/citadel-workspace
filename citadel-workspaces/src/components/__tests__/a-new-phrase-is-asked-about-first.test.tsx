/**
 * A new recovery phrase is made at once only where nothing has to be asked first. From each place
 * that offers one (Settings' button, its unchecked-phrase reminder, the recovery console), an
 * account with other devices is stopped unless someone else may have the phrase, and one whose
 * other devices cannot be ruled out is told first; either way the person says whether they have
 * the current phrase before it is replaced.
 *
 * Doubled at the I/O seams, as settings-reminds-of-an-unchecked-phrase.test.tsx does.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { World } from '@/lib/sign-in/__tests__/helpers';
import type { AccountRef } from '@/lib/sign-in/types';
import type { FakeAccount } from '@/lib/sign-in/__tests__/fake-agent';

const h: { w: World; records: Map<string, unknown> } = vi.hoisted(() => ({ w: undefined as unknown as World, records: new Map<string, unknown>() }));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  getSelectedUser: async (): Promise<Record<string, unknown>> => ({ selectedUsername: 'alice', selectedCid: 7n, selectedServerAddress: 'bench.work.avarok.net' }),
}));
vi.mock('@/lib/connection', () => ({ connectionManager: { getTabSelectedSession: async (): Promise<null> => null } }));
vi.mock('@/lib/sign-in', async (orig: () => Promise<Record<string, unknown>>) => ({ ...(await orig()), browserSignInDeps: (): World['deps'] => h.w.deps }));
vi.mock('@/lib/storage-utils', async () => (await import('@/lib/storage/__tests__/doubles/memory-storage')).memoryStorageUtils(h.records));

import { SignInKeysSection } from '../passkey/SignInKeysSection';
import { ConsolePhrase } from '../recovery/ConsolePhrase';
import { world } from '@/lib/sign-in/__tests__/helpers';
import { tenantOf } from '@/lib/sign-in/factors';
import { recordPhraseCheck } from '@/lib/recovery/phrase-unchecked';
import { NEW_PHRASE_RISK_COPY as COPY } from '@/lib/recovery/new-phrase-copy';

const SERVER: string = 'bench.work.avarok.net';
const ALICE: AccountRef = { tenant: tenantOf(SERVER), cid: 7n, username: 'alice' };
const PASSWORD: string = 'correct horse battery';
let alice: FakeAccount;

const replaced = (): boolean => h.w.agent.sent.some(([v, b]) => v === 'SignInManagement' && b.op === 'RegenerateRecoveryPhrase');
async function stepUp(): Promise<void> {
  fireEvent.change(await screen.findByLabelText('Your password'), { target: { value: PASSWORD } });
  fireEvent.click(screen.getByTestId('step-up-submit'));
}

/** Each way in, up to the press that asks for a new phrase. */
const WAYS: Record<string, () => Promise<void>> = {
  'Settings\' button': async () => {
    render(<SignInKeysSection />);
    fireEvent.click(await screen.findByTestId('show-sign-in-keys'));
    await stepUp();
    fireEvent.click(await screen.findByTestId('regenerate-recovery-phrase'));
  },
  'the unchecked-phrase reminder': async () => {
    await recordPhraseCheck(ALICE, false);
    render(<SignInKeysSection />);
    fireEvent.click(await screen.findByTestId('recovery-phrase-unchecked-fix'));
  },
  'the recovery console': async () => {
    render(<ConsolePhrase send={h.w.deps.send} account={ALICE} serverAddress={SERVER} onDone={(): void => undefined} />);
    fireEvent.click(screen.getByTestId('console-phrase-make'));
  },
};
const IN_SETTINGS: string[] = Object.keys(WAYS).filter((way: string): boolean => way !== 'the recovery console');

beforeEach(() => {
  h.w = world(false);
  h.records.clear();
  alice = h.w.agent.account('alice');
});
afterEach(() => h.w.stop());

describe('with other devices, from Settings', () => {
  const way: string = 'Settings\' button';

  it('is stopped where the account has other devices, and says what someone without the phrase should do', async () => {
    alice.devices = { role: 'Primary', deviceId: 'aa', approved: [{ id: 'bb', revoked: false }] };
    await WAYS[way]();
    const panel: HTMLElement = await screen.findByTestId('new-phrase-risk');
    expect(panel).toHaveAttribute('data-risk', 'several');
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    expect(panel).toHaveTextContent(COPY.warning);
    expect(panel).toHaveTextContent(COPY.blocked);
    expect(panel).toHaveTextContent(COPY.neverWritten);
    expect(screen.queryByTestId('new-phrase-make')).toBeNull();
    expect(replaced()).toBe(false);
  });

  it('goes on when someone else may have the phrase, only once the person says whether they have it', async () => {
    alice.devices = { role: 'Certified', deviceId: 'bb', approved: [] };
    await WAYS[way]();
    fireEvent.click(await screen.findByTestId('new-phrase-stolen'));
    expect(document.activeElement).toBe(screen.getByText(COPY.question));
    expect(screen.getByTestId('new-phrase-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('new-phrase-not-kept'));
    expect(screen.getByTestId('new-phrase-not-kept-detail')).toHaveTextContent(COPY.notKeptDetail);
    fireEvent.click(screen.getByTestId('new-phrase-kept'));
    expect(screen.queryByTestId('new-phrase-not-kept-detail')).toBeNull();
    expect(replaced()).toBe(false);
    fireEvent.click(screen.getByTestId('new-phrase-make'));
    await stepUp();
    expect(await screen.findAllByTestId('recovery-phrase-word')).toHaveLength(24);
    expect(replaced()).toBe(true);
  });

  it('the unchecked-phrase reminder waits until the devices are known, so what it says never changes', async () => {
    await recordPhraseCheck(ALICE, false);
    const { send } = h.w.deps;
    let release: () => void = (): void => undefined;
    const asked: Promise<void> = new Promise((seen) => {
      h.w.deps.send = async (request: Parameters<typeof send>[0]): Promise<void> => { seen(); await new Promise<void>((go) => { release = go; }); await send(request); };
    });
    render(<SignInKeysSection />);
    await asked;
    expect(screen.queryByTestId('recovery-phrase-unchecked')).toBeNull();
    release();
    expect(await screen.findByTestId('recovery-phrase-unchecked')).toBeInTheDocument();
  });

  it('the unchecked-phrase reminder offers no new phrase, which would only be stopped', async () => {
    alice.devices = { role: 'Certified', deviceId: 'bb', approved: [] };
    await recordPhraseCheck(ALICE, false);
    render(<SignInKeysSection />);
    await waitFor((): void => { expect(screen.queryByTestId('recovery-phrase-unchecked-fix')).toBeNull(); expect(screen.getByTestId('recovery-phrase-unchecked')).toHaveTextContent('nobody can recover your account if you lose your password'); });
  });
});

describe.each(IN_SETTINGS)('a new phrase from %s', (way: string) => {
  it('is told of the risk first, and not stopped, where a device was removed', async () => {
    alice.devices = { role: 'Primary', deviceId: 'aa', approved: [{ id: 'bb', revoked: true }] };
    await WAYS[way]();
    const panel: HTMLElement = await screen.findByTestId('new-phrase-risk');
    expect(panel).toHaveAttribute('data-risk', 'unsure');
    expect(panel).toHaveTextContent(COPY.warning);
    expect(panel).not.toHaveTextContent(COPY.blocked);
    expect(screen.getByTestId('new-phrase-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('new-phrase-cancel'));
    await waitFor((): void => { expect(screen.queryByTestId('new-phrase-risk')).toBeNull(); });
    expect(document.activeElement).toHaveAttribute('data-testid', way === 'the unchecked-phrase reminder' ? 'recovery-phrase-unchecked-fix' : 'regenerate-recovery-phrase');
    expect(replaced()).toBe(false);
  });
});

describe.each(IN_SETTINGS)('with one device, from %s', (way: string) => {
  it('is told first where the phrase was replaced before, or used to recover', async () => {
    for (const phrase of [{ phraseId: 3, phraseUsedMs: null }, { phraseId: 2, phraseUsedMs: 9n }]) {
      Object.assign(alice, phrase);
      await WAYS[way]();
      await stepUp();
      expect(await screen.findByTestId('new-phrase-risk')).toHaveAttribute('data-risk', 'unsure');
      expect(replaced()).toBe(false);
      document.body.innerHTML = '';
    }
  });

  it('keeps the keyboard on the button through the check, and gives it back when the password is not given', async () => {
    const id: string = way === 'the unchecked-phrase reminder' ? 'recovery-phrase-unchecked-fix' : 'regenerate-recovery-phrase';
    const { send } = h.w.deps;
    let release: () => void = (): void => undefined;
    const held: Promise<void> = new Promise((resolve) => { release = resolve; });
    const checks: Mock = vi.fn();
    let pressed: boolean = false;
    // The agent's answer about the devices is held back from the press on, so the check can be looked at.
    h.w.deps.send = async (request: Parameters<typeof send>[0]): Promise<void> => {
      if (pressed && 'GetDeviceStanding' in (request as object)) { checks(); await held; }
      await send(request);
    };
    document.addEventListener('click', (e: Event): void => { pressed ||= (e.target as HTMLElement).closest(`[data-testid="${id}"]`) !== null; }, { capture: true });
    await WAYS[way]();
    const button: HTMLElement = screen.getByTestId(id);
    button.focus();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(checks).toHaveBeenCalledOnce();
    release();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor((): void => { expect(screen.queryByTestId('step-up-submit')).toBeNull(); });
    expect(document.activeElement).toBe(screen.getByTestId(id));
    expect(replaced()).toBe(false);
  });

  it('is made at once where the phrase is the first and was never used', async () => {
    await WAYS[way]();
    await stepUp();
    expect(await screen.findAllByTestId('recovery-phrase-word')).toHaveLength(24);
    expect(screen.queryByTestId('new-phrase-risk')).toBeNull();
  });
});

it('in the recovery console, whose session may not ask about devices, is told first and can go on', async () => {
  h.w.agent.recoverySessions.add(7n);
  await WAYS['the recovery console']();
  expect(await screen.findByTestId('new-phrase-risk')).toHaveAttribute('data-risk', 'unsure');
  expect(screen.getByTestId('new-phrase-make')).toBeDisabled();
  expect(replaced()).toBe(false);
  fireEvent.click(screen.getByTestId('new-phrase-cancel'));
  expect(document.activeElement).toBe(screen.getByTestId('console-phrase-make'));
  fireEvent.click(screen.getByTestId('console-phrase-make'));
  await screen.findByTestId('new-phrase-risk');
  fireEvent.click(screen.getByTestId('new-phrase-kept'));
  fireEvent.click(screen.getByTestId('new-phrase-make'));
  expect(await screen.findAllByTestId('recovery-phrase-word')).toHaveLength(24);
});
