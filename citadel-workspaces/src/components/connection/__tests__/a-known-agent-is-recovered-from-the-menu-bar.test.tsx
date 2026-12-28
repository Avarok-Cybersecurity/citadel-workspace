/**
 * A Citadel Agent known on this computer whose certificate this page no longer holds: the dialog
 * says to open Citadel from the menu bar, Try again retries, and running Citadel in this tab is
 * only the person's choice, behind Other options, with what it does said under it.
 *
 * No mocks: the real dialog over the window's stores; `onRetry` is the dialog's own input.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import { NOT_REACHABLE_TITLE } from '@/lib/connection-states/agent-pill';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { browserCopyAge, installedAgentRecovery, personChoseTheBrowser } from '@/lib/mobile-onboarding/installed-agent-recovery';

const MAC: Navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 } as unknown as Navigator;
const COPY: typeof AGENT_SETUP_COPY.recoverAgent = AGENT_SETUP_COPY.recoverAgent;

describe('a known agent this page could not reach', () => {
  let retries: number = 0;
  const onRetry = (): Promise<void> => { retries += 1; return Promise.reject(new Error('every stored certificate hash failed')); };

  beforeEach(() => {
    retries = 0;
    agentSeen.set('seen');
    agentMode.set('loopback');
    installedAgentRecovery.set('needed');
    browserCopyAge.set({ kind: 'unknown' });
  });

  async function open(): Promise<HTMLElement> {
    render(<ConnectionRetryModal isOpen onClose={(): void => undefined} onRetry={onRetry} maxRetries={1} navigatorRef={MAC} />);
    const dialog: HTMLElement = await screen.findByTestId('connection-retry-modal');
    await waitFor(() => expect(dialog).toHaveAttribute('data-state-kind', 'menu-bar-recovery'));
    return dialog;
  }

  it('says to open Citadel from the menu bar, with Try again as the one action', async () => {
    const dialog: HTMLElement = await open();
    expect(within(dialog).getByRole('heading')).toHaveTextContent(COPY.title);
    expect(within(dialog).getByText(COPY.sentence)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByTestId('connection-primary')).toHaveTextContent(COPY.tryAgain));
    expect(within(dialog).queryByText(AGENT_SETUP_COPY.modal.howToInstall)).toBeNull();
    expect(within(within(dialog).getByTestId('connection-actions')).queryByRole('link', { name: /Download/ })).toBeNull();
  });

  // The record that an agent answered here outlives an uninstall, so this dialog can stand for good.
  // Control: `advanced: 'none'` on menu-bar-recovery (connection-states.ts) -> no toggle, no download.
  it('still offers this computer\'s installer, behind Advanced, for an agent that was removed', async () => {
    const dialog: HTMLElement = await open();
    const advanced: HTMLElement = within(dialog).getByTestId('agent-setup-advanced-toggle');
    const download: HTMLElement = within(advanced).getByRole('link', { name: AGENT_SETUP_COPY.modal.buttons.mac });
    expect(download).not.toBeVisible();
    await act(async () => { fireEvent.click(within(advanced).getByText(AGENT_SETUP_COPY.advanced.toggle)); });
    expect(download).toBeVisible();
  });

  it('warns, beside the takeover, when this browser\'s copy of the accounts is old, and not when it is fresh', async () => {
    browserCopyAge.set({ kind: 'stale', lapsedAgoMs: 21 * 86_400_000 });
    const dialog: HTMLElement = await open();
    expect(within(dialog).getByTestId('connection-stale-copy')).toHaveTextContent('was last brought up to date 21 days ago');
    // NEGATIVE CONTROL: the same dialog over a copy mirrored moments ago says nothing of it.
    act(() => browserCopyAge.set({ kind: 'fresh' }));
    expect(within(dialog).queryByTestId('connection-stale-copy')).toBeNull();
  });

  it('says the agent is out of reach where it only is away, and offers the old copy no louder than that', async () => {
    installedAgentRecovery.set('waiting');
    browserCopyAge.set({ kind: 'given', lapsedAgoMs: 3 * 86_400_000 });
    render(<ConnectionRetryModal isOpen onClose={(): void => undefined} onRetry={onRetry} maxRetries={1} navigatorRef={MAC} />);
    const dialog: HTMLElement = await screen.findByTestId('connection-retry-modal');
    await waitFor(() => expect(dialog).toHaveAttribute('data-state-kind', 'agent-away'));
    expect(within(dialog).getByRole('heading')).toHaveTextContent(NOT_REACHABLE_TITLE);
    const others: HTMLElement = within(dialog).getByTestId('connection-other-options');
    expect(within(others).getByRole('button', { name: COPY.useBrowser })).not.toBeVisible();
    await act(async () => { fireEvent.click(within(others).getByText(COPY.otherOptions)); });
    expect(within(others).getByTestId('connection-stale-copy')).toBeVisible();
    expect(within(others).getByTestId('connection-stale-copy')).toHaveTextContent('is from 3 days ago');
    expect(within(others).getByRole('button', { name: COPY.useBrowser })).toHaveAccessibleDescription(/is from 3 days ago.*can be lost/);
  });

  it('keeps the takeover collapsed, and runs it only when the person chooses it', async () => {
    const dialog: HTMLElement = await open();
    const use: HTMLElement = within(within(dialog).getByTestId('connection-other-options')).getByRole('button', { name: COPY.useBrowser });
    expect(use).not.toBeVisible();
    expect(within(dialog).getByText(COPY.useBrowserWhy)).not.toBeVisible();
    expect(personChoseTheBrowser()).toBe(false);
    const before: number = retries;

    await act(async () => { fireEvent.click(use); });

    expect(personChoseTheBrowser()).toBe(true);
    expect(installedAgentRecovery.get()).toBe('none');
    await waitFor(() => expect(retries).toBeGreaterThan(before));
  });
});
