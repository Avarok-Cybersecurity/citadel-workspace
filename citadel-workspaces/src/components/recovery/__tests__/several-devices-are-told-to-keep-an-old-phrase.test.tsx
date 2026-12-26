/**
 * Only an account the agent knows to have several devices is told to keep an older recovery phrase;
 * closed, the line returns once, a day later, and then stays away for that account, in any tab.
 * Doubled at the I/O seams: the tab's account, browser storage, and the agent (fake-agent.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { World } from '@/lib/sign-in/__tests__/helpers';
import type { FakeAccount } from '@/lib/sign-in/__tests__/fake-agent';
import type { FakeDevices } from '@/lib/sign-in/__tests__/fake-agent-devices';

const h: { w: World; records: Map<string, unknown>; cid: bigint } = vi.hoisted(() => ({ w: undefined as unknown as World, records: new Map<string, unknown>(), cid: 7n }));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  getSelectedUser: async (): Promise<Record<string, unknown>> => ({ selectedUsername: 'alice', selectedCid: h.cid, selectedServerAddress: 'bench.work.avarok.net' }),
}));
vi.mock('@/lib/connection', () => ({ connectionManager: { getTabSelectedSession: async (): Promise<null> => null } }));
vi.mock('@/lib/sign-in', async (orig: () => Promise<Record<string, unknown>>) => ({ ...(await orig()), browserSignInDeps: (): World['deps'] => h.w.deps }));
vi.mock('@/lib/storage-utils', async () => (await import('@/lib/storage/__tests__/doubles/memory-storage')).memoryStorageUtils(h.records));

import { world } from '@/lib/sign-in/__tests__/helpers';
import { KeepPhraseNotice } from '../KeepPhraseNotice';

const DAY: number = 24 * 60 * 60 * 1000;
const SEVERAL: FakeDevices = { role: 'Primary', deviceId: 'aa', approved: [{ id: 'bb', revoked: false }] };
let alice: FakeAccount;
let now: number;

/** A new tab: whether the line is there once the agent has answered. */
async function tab(): Promise<boolean> {
  cleanup();
  const asked: number = h.w.agent.sent.length;
  render(<KeepPhraseNotice />);
  await waitFor((): void => { expect(h.w.agent.sent.length).toBeGreaterThan(asked); }, { timeout: 200 }).catch((): void => undefined);
  await new Promise<void>((r) => setTimeout(r, 20));
  return screen.queryByTestId('keep-phrase-notice') !== null;
}

beforeEach(() => {
  h.w = world(false);
  h.records.clear();
  h.cid = 7n;
  alice = h.w.agent.account('alice');
  now = 1_000 * DAY;
  vi.spyOn(Date, 'now').mockImplementation((): number => now);
});
afterEach(() => { h.w.stop(); vi.restoreAllMocks(); });

describe('the line about an older recovery phrase', () => {
  it.each<[string, FakeDevices, boolean]>([
    ['a first device with one it approved', SEVERAL, true],
    ['a device another approved', { role: 'Certified', deviceId: 'bb', approved: [] }, true],
    ['the only device', { role: 'Primary', deviceId: null, approved: [] }, false],
    ['a first device whose others were all removed', { role: 'Primary', deviceId: 'aa', approved: [{ id: 'bb', revoked: true }] }, false],
  ])('on %s', async (_which: string, devices: FakeDevices, shown: boolean) => {
    alice.devices = devices;
    expect(await tab()).toBe(shown);
  });

  it('is not shown where the agent will not say', async () => {
    alice.devices = SEVERAL;
    h.w.agent.recoverySessions.add(7n);
    expect(await tab()).toBe(false);
  });

  it('returns once after it is closed, a day later, and then stays away', async () => {
    alice.devices = SEVERAL;
    expect(await tab()).toBe(true);
    fireEvent.click(screen.getByTestId('keep-phrase-close'));
    expect(screen.queryByTestId('keep-phrase-notice')).toBeNull();
    now += DAY - 1;
    expect(await tab()).toBe(false);
    now += 1;
    expect(await tab()).toBe(true);
    fireEvent.click(screen.getByTestId('keep-phrase-close'));
    now += 100 * DAY;
    expect(await tab()).toBe(false);
  });

  it('says which device to open files on, when asked', async () => {
    alice.devices = SEVERAL;
    await tab();
    expect(screen.getByTestId('keep-phrase-notice')).toHaveTextContent("unless it's lost or stolen");
    expect(screen.getByTestId('keep-phrase-detail')).not.toBeVisible();
    fireEvent.click(screen.getByTestId('keep-phrase-more'));
    expect(screen.getByTestId('keep-phrase-detail')).toBeVisible();
    expect(screen.getByTestId('keep-phrase-detail')).toHaveTextContent('Open them on the device you stored them from while it still works');
    expect(screen.getByTestId('keep-phrase-detail')).toHaveTextContent('Don\'t use "Remove account" to fix this: it can delete the account for good');
  });
});
