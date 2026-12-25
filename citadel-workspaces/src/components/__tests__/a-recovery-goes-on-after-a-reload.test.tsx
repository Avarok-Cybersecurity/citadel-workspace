/**
 * A reload, or a phone dropping the tab, while the recovery console is open: the page finds the
 * recovery again, says what happened, and asks for the phrase alone.
 *
 * Doubled at the seams of the other sign-in form tests (login-world.ts). IndexedDB is a Map that
 * outlives the "page"; the Web Locks are held by the page and freed with it, as the browser does.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { FakeAccount } from '@/lib/sign-in/__tests__/fake-agent';

const disk: Map<string, unknown> = vi.hoisted((): Map<string, unknown> => new Map<string, unknown>());
vi.mock('@/lib/storage-utils', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  dbGet: async (_s: unknown, key: string): Promise<unknown> => structuredClone(disk.get(key)),
  dbPut: async (_s: unknown, key: string, value: unknown): Promise<void> => { disk.set(key, structuredClone(value)); },
  dbDelete: async (_s: unknown, key: string): Promise<void> => { disk.delete(key); },
}));
vi.mock('@/lib/websocket-service', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).websocketServiceDouble(orig));
vi.mock('@/lib/connection', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).connectionDouble(orig));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).tabContextDouble(orig));
vi.mock('@/lib/post-auth-setup', async () => ({ postAuthSetup: (await import('./login-world')).loginWorld.postAuth }));
vi.mock('@/lib/session-startup-service', () => ({}));
vi.mock('@/lib/passkey', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).passkeyDouble(orig));
vi.mock('@/lib/admission', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).admissionDouble(orig));
vi.mock('@/lib/sign-in', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).signInDouble(orig));

import { Login } from '../Login';
import { useInterruptedRecovery } from '@/pages/use-interrupted-recovery';
import { world } from '@/lib/sign-in/__tests__/helpers';
import { loginWorld as h } from './login-world';
import { CONSOLE_COPY, RECOVER_COPY } from '@/lib/recovery/copy';

const SERVER: string = 'bench.work.avarok.net';
let alice: FakeAccount;
let opened: Mock;
/** Locks held by the page that is up; a reload frees them. */
let held: Set<string> = new Set<string>();

function pageLocks(): Pick<LockManager, 'request' | 'query'> {
  const mine: Set<string> = held;
  return {
    query: async (): Promise<LockManagerSnapshot> => ({ held: [...mine].map((name: string): LockInfo => ({ name, mode: 'exclusive' })), pending: [] }),
    request: (async (name: string, step: (lock: Lock) => Promise<void>): Promise<void> => {
      mine.add(name);
      try { await step({ name, mode: 'exclusive' }); } finally { mine.delete(name); }
    }) as LockManager['request'],
  };
}

function Page(): JSX.Element {
  useInterruptedRecovery(opened);
  return <Login onNext={(): void => undefined} initialUsername={undefined} resumeRecovery />;
}
const open = (): void => { render(<MemoryRouter><Page /></MemoryRouter>); };
const field = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const recovers = (): Record<string, unknown>[] => h.w.agent.sent.filter(([v]) => v === 'RecoverAccount').map(([, b]) => b);
const paste = (phrase: string[]): void => { fireEvent.paste(field('recovery-word-0'), { clipboardData: { getData: (): string => phrase.join(' ') } }); };

/** The page goes at once, with nothing of it run again: no unmount, only its locks are freed. */
function reload(): void {
  const gone: HTMLElement[] = [...document.body.children] as HTMLElement[];
  gone.forEach((e: HTMLElement): void => e.remove());
  held = new Set<string>();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: pageLocks() });
  open();
}

async function atTheConsole(): Promise<void> {
  open();
  fireEvent.click(screen.getByTestId('login-recover-account'));
  await screen.findByTestId('recover-account');
  fireEvent.change(field('recover-username'), { target: { value: 'alice' } });
  fireEvent.change(field('recover-server'), { target: { value: SERVER } });
  paste(alice.phrase);
  fireEvent.click(screen.getByTestId('recover-submit'));
  await screen.findByTestId('recovery-console');
  await waitFor(() => expect(disk.size).toBe(1));
}

beforeEach((): void => {
  h.w = world(false);
  alice = h.w.agent.account('alice');
  alice.heldHere = false;
  opened = vi.fn();
  disk.clear();
  held = new Set<string>();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: pageLocks() });
});
afterEach((): void => { cleanup(); h.w.stop(); h.discovered = null; Reflect.deleteProperty(navigator, 'locks'); });

describe('a reload with the recovery console open', () => {
  it('says so, asks for the phrase alone, and is back in the console, which still says the other devices are signed out', async () => {
    await atTheConsole();
    h.discovered = { required: true, siteKey: 'site', identity: 'bench' } as never;
    reload();
    expect(await screen.findByText(RECOVER_COPY.interrupted)).toBeInTheDocument();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(field('recover-username').value).toBe('alice');
    expect(field('recover-server').value).toBe(SERVER);
    expect(field('recover-username')).toHaveAttribute('readonly');
    expect(field('recover-server')).toHaveAttribute('readonly');
    expect(field('recover-device')).toBeNull();
    paste(alice.phrase);
    fireEvent.click(screen.getByRole('button', { name: RECOVER_COPY.goOn }));
    await screen.findByTestId('recovery-console');
    expect(recovers()).toHaveLength(2);
    expect(recovers()[1].admission_token).toBeNull();
    expect(screen.getByTestId('recovery-console-devices-signed-out')).toHaveTextContent(CONSOLE_COPY.devicesSignedOut);
  });

  it('keeps no word of the phrase in this browser', async () => {
    await atTheConsole();
    const kept: string = JSON.stringify([...disk.entries()]);
    expect(kept).toContain('alice');
    for (const word of alice.phrase) expect(kept).not.toContain(word);
  });

  it('shows the agent\'s words for a wrong phrase, and lets the person try again', async () => {
    await atTheConsole();
    reload();
    await screen.findByText(RECOVER_COPY.interrupted);
    paste([...alice.phrase].reverse());
    fireEvent.click(screen.getByTestId('recover-submit'));
    expect(await screen.findByTestId('recover-error')).toHaveTextContent(/authentication failed/i);
    paste(alice.phrase);
    fireEvent.click(screen.getByTestId('recover-submit'));
    await screen.findByTestId('recovery-console');
  });

  it('offers nothing once the person went back to the sign-in', async () => {
    await atTheConsole();
    reload();
    await screen.findByText(RECOVER_COPY.interrupted);
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    await waitFor(() => expect(disk.size).toBe(0));
    // The agent may hold the recovery still, and refuses a password until the phrase ends it.
    expect(await screen.findByTestId('login-recovery-left-open')).toHaveTextContent(RECOVER_COPY.leftOpen);
    fireEvent.click(screen.getByTestId('login-recover-account'));
    expect(await screen.findByText(RECOVER_COPY.body)).toBeInTheDocument();
    expect(field('recover-username')).not.toHaveAttribute('readonly');
    opened.mockClear();
    reload();
    await screen.findByTestId('login-submit');
    await new Promise<void>((r: () => void): void => { setTimeout(r, 20); });
    expect(opened).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recover-account')).toBeNull();
  });

  it('offers nothing after the console signed the recovery out', async () => {
    await atTheConsole();
    fireEvent.click(screen.getByTestId('recovery-console-sign-out'));
    await screen.findByTestId('login-submit');
    await waitFor(() => expect(disk.size).toBe(0));
    expect(screen.queryByTestId('login-recovery-left-open')).toBeNull();
    opened.mockClear();
    reload();
    await screen.findByTestId('login-submit');
    await new Promise<void>((r: () => void): void => { setTimeout(r, 20); });
    expect(opened).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recover-account')).toBeNull();
  });

  it('says nothing of an open recovery to someone who left a new one', async () => {
    open();
    fireEvent.click(screen.getByTestId('login-recover-account'));
    await screen.findByTestId('recover-account');
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    await screen.findByTestId('login-submit');
    expect(screen.queryByTestId('login-recovery-left-open')).toBeNull();
  });

  it('is not offered in a second window while the first still shows it', async () => {
    await atTheConsole();
    cleanupViewOnly();
    open();
    await new Promise<void>((r: () => void): void => { setTimeout(r, 20); });
    expect(opened).toHaveBeenCalledTimes(0);
    expect(screen.queryByText(RECOVER_COPY.interrupted)).toBeNull();
  });
});

/** The first window stays up: out of the queries' way, its locks held. */
function cleanupViewOnly(): void {
  ([...document.body.children] as HTMLElement[]).forEach((e: HTMLElement): void => e.remove());
}
