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
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery, personChoseTheBrowser } from '@/lib/mobile-onboarding/installed-agent-recovery';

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
    expect(within(dialog).queryByRole('link', { name: /Download/ })).toBeNull();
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
