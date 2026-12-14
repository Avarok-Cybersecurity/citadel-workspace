/**
 * The connection dialog says one state per problem, in the approved words (2026-12-13), with
 * one primary action, the rest collapsed, and nothing that counts retries out loud.
 *
 * No mocks: the dialog is given its own `onRetry`, and its inputs are the window's real stores
 * and a navigator, set as each case needs.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, render, screen, within, waitFor } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { pageTypesHash } from '@/lib/agent-update/types-step';
import { releasedAgent } from '@/lib/agent-update/released-agent';

const nav = (platform: string, userAgent: string, permissions?: Permissions): Navigator =>
  ({ platform, userAgent, maxTouchPoints: 0, permissions }) as unknown as Navigator;
const MAC: Navigator = nav('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
const IPHONE: Navigator = nav('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
const denied = (): Permissions => ({
  query: (): Promise<PermissionStatus> => Promise.resolve({ state: 'denied', addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as PermissionStatus),
}) as unknown as Permissions;

const failing = (): Promise<void> => Promise.reject(new Error('WebSocket to the agent closed before opening (1006)'));

async function open(navigatorRef: Navigator, onClose: () => void = (): void => undefined): Promise<HTMLElement> {
  render(<ConnectionRetryModal isOpen onClose={onClose} onRetry={failing} navigatorRef={navigatorRef} />);
  return screen.findByTestId('connection-retry-modal');
}

describe('the connection dialog', () => {
  beforeEach(() => {
    agentSeen.set('seen');
    agentMode.set('loopback');
    agentFacts.set({});
    pageTypesHash.set(null);
    releasedAgent.set(null);
  });

  it('on a device that has reached an agent: can’t reach it, Try again, no install help', async () => {
    const dialog: HTMLElement = await open(MAC);
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Can’t reach Citadel Agent');
    expect(within(dialog).getByText('Open Citadel Agent on this computer, then try again.')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeEnabled());
    // The reinstall download waits inside the collapsed Advanced setup, as the design has it.
    expect(within(dialog).getByTestId('agent-download-macos-app')).not.toBeVisible();
    expect(within(dialog).queryByText('How to install')).toBeNull();
  });

  it('closes itself when the agent answers', async () => {
    let closed: number = 0;
    await open(MAC, (): void => { closed += 1; });
    act(() => { eventEmitter.emit('on-ws-connection-success'); });
    expect(closed).toBeGreaterThan(0);
  });

  it('never counts retries or counts down', async () => {
    const dialog: HTMLElement = await open(MAC);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeEnabled());
    expect(dialog.textContent).not.toMatch(/attempt|next retry|retry in|\d+\s*s\b|waiting to retry/i);
  });

  it('keeps the raw error and Advanced setup collapsed', async () => {
    const dialog: HTMLElement = await open(MAC);
    await waitFor(() => expect(within(dialog).getByTestId('connection-technical-details')).toBeInTheDocument());
    for (const id of ['connection-technical-details', 'agent-setup-advanced-toggle']) {
      expect(within(dialog).getByTestId(id)).not.toHaveAttribute('open');
    }
    expect(within(dialog).getByTestId('connection-technical-details')).toHaveTextContent(/\(1006\)\. Last tried \d\d:\d\d:\d\d\./);
  });

  it('on a device that never reached one: one download for this OS, steps collapsed, no Try again', async () => {
    agentSeen.set('never');
    const dialog: HTMLElement = await open(MAC);
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Get Citadel Agent');
    expect(within(dialog).getByText('Citadel needs a small app on this computer to keep you connected.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Download for Mac/ })).toBeInTheDocument();
    expect(within(dialog).getByTestId('connection-how-to-install-toggle')).not.toHaveAttribute('open');
    expect(within(dialog).queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('when Chrome blocks loopback: names the setting, Reload page, no install help', async () => {
    agentSeen.set('never');
    const dialog: HTMLElement = await open(nav('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', denied()));
    await waitFor(() => expect(within(dialog).getByRole('heading')).toHaveTextContent('Allow access to Citadel Agent'));
    expect(within(dialog).getByTestId('connection-path')).toHaveTextContent('Site settings›Local network access›Allow');
    expect(within(dialog).getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    expect(within(dialog).queryByTestId('agent-download-macos-app')).toBeNull();
  });

  it('when the in-page agent is the one that stopped: reload this tab', async () => {
    agentMode.set('worker');
    const dialog: HTMLElement = await open(IPHONE);
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Citadel stopped in this tab');
    expect(within(dialog).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('on a phone with no agent to run: open Citadel on a computer', async () => {
    agentSeen.set('never');
    const dialog: HTMLElement = await open(IPHONE);
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Open Citadel on a computer');
    expect(within(dialog).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it('when the agent is too old for this page: update it, naming the version', async () => {
    releasedAgent.set('0.9.2');
    agentFacts.set({ version: '0.8.7', typesHash: '3f9a1c07aa' });
    pageTypesHash.set('b81e44d2bb');
    const dialog: HTMLElement = await open(MAC);
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Update Citadel Agent');
    expect(within(dialog).getByText('This page needs version 0.9.2, and updating signs you out on this computer.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Download 0.9.2' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('connection-technical-details')).toHaveTextContent('Citadel Agent 0.8.7 · this page expects 0.9.2 · types 3f9a1c07 ≠ b81e44d2');
  });
});
