/**
 * An agent on this computer that turned this page away, as a person sees it: the dialog where the
 * page does not go on by itself, the pill, and the notice where the browser runs Citadel. Each says
 * so without claiming whose agent it is, says where to turn, and offers no install.
 *
 * No mocks: the real components over the window's stores; `onRetry` is the dialog's own input.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { AgentInBrowserNotice } from '@/components/agent-setup/AgentInBrowserNotice';
import { AgentDownloadChip } from '@/components/agent-setup/AgentDownloadChip';
import { bugReportRequest } from '@/lib/bug-report/request';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import { downTitle } from '@/lib/connection-states/agent-pill';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentRefusesThisPage } from '@/lib/mobile-onboarding/agent-refusal';
import { browserCopyAge, installedAgentRecovery, personChoseTheBrowser } from '@/lib/mobile-onboarding/installed-agent-recovery';

const MAC: Navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 } as unknown as Navigator;
const INSTALL: RegExp = /download|install|get citadel agent/i;
const store: { get: () => Promise<unknown>; put: () => Promise<void> } = { get: async (): Promise<unknown> => undefined, put: async (): Promise<void> => undefined };

beforeAll(async (): Promise<void> => { await import('@/components/connection/ConnectionProblem'); });
beforeEach(() => { agentMode.set('undecided'); agentRefusesThisPage.set(true); browserCopyAge.set({ kind: 'unknown' }); bugReportRequest.set(null); });
afterEach(() => { installedAgentRecovery.set('none'); agentRefusesThisPage.set(false); });

describe('where the page does not go on by itself', () => {
  async function open(): Promise<HTMLElement> {
    installedAgentRecovery.set('refused');
    render(<ConnectionRetryModal isOpen onClose={(): void => undefined} onRetry={() => Promise.reject(new Error('refused'))} maxRetries={1} navigatorRef={MAC} />);
    const dialog: HTMLElement = await screen.findByTestId('connection-retry-modal');
    await waitFor(() => expect(dialog).toHaveAttribute('data-state-kind', 'agent-refused'));
    return dialog;
  }

  it.each(['never', 'seen'] as const)('says why and what to do, and offers no install (an agent %s here)', async (seen) => {
    agentSeen.set(seen);
    const dialog: HTMLElement = await open();
    expect(within(dialog).getByRole('heading')).toHaveTextContent('This Citadel Agent isn’t available to you');
    expect(dialog).toHaveTextContent('It couldn’t confirm that this page is yours, so it didn’t connect. If another user of this computer started it, ask them to quit Citadel Agent, then open yours. If you started it, restart it.');
    await waitFor(() => expect(within(dialog).getByTestId('connection-primary')).toHaveTextContent('Try again'));
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    expect(within(dialog).getByTestId('agent-refused-report'), 'opening it does not put Enter on the report').not.toHaveFocus();
    expect(dialog.textContent).not.toMatch(INSTALL);
    expect(within(dialog).queryAllByRole('link')).toEqual([]);
  });

  it('says to quit the agent before the way to use this browser beside it', async () => {
    const dialog: HTMLElement = await open();
    fireEvent.click(within(dialog).getByText('Other options'));
    const first: HTMLElement = within(dialog).getByText('First quit the Citadel Agent on this computer, or ask the person who started it to quit it. It may still have your accounts open.');
    const use: HTMLElement = within(dialog).getByTestId('connection-use-browser');
    expect(first.compareDocumentPosition(use) & Node.DOCUMENT_POSITION_FOLLOWING, 'above the button').toBeTruthy();
    expect(use).toHaveAccessibleDescription(expect.stringMatching(/First quit the Citadel Agent.*takes your accounts over/));
  });

  it('says where to turn, in plain sight, and opens the report', async () => {
    const dialog: HTMLElement = await open();
    const help: HTMLElement = within(dialog).getByRole('button', { name: 'contact support' });
    expect(help).toBeVisible();
    expect(help.parentElement).toHaveTextContent('If this keeps happening, contact support.');
    fireEvent.click(help);
    expect(bugReportRequest.get()).toEqual({ surface: 'agent-connection', opener: help });
  });

  it('runs Citadel in the browser only when the person chooses it', async () => {
    const dialog: HTMLElement = await open();
    const use: HTMLElement = within(within(dialog).getByTestId('connection-other-options')).getByRole('button', { name: 'Use this browser instead' });
    expect(use).not.toBeVisible();
    expect(personChoseTheBrowser()).toBe(false);
    await act(async () => { fireEvent.click(use); });
    expect(personChoseTheBrowser()).toBe(true);
  });

  it('is called the same wherever "down" is said', () => {
    expect(downTitle('refused')).toBe('This Citadel Agent isn’t available to you');
    expect(downTitle('waiting')).toBe('Can’t reach Citadel Agent');
  });
});

describe('where the browser runs Citadel', () => {
  const notice = (known: boolean): void => {
    agentMode.set('worker');
    render(<MemoryRouter><AgentInBrowserNotice mode={agentMode} refuses={agentRefusesThisPage} computer installedKnownHere={async (): Promise<boolean> => known} /></MemoryRouter>);
  };

  it('says that the agent didn’t accept it, to a browser that never knew one too, and offers no install', async () => {
    notice(false);
    const said: HTMLElement = await screen.findByTestId('agent-in-browser');
    expect(said).toHaveTextContent('The Citadel Agent on this computer didn’t accept this browser. Another user of this computer may have started it. You’re using Citadel in this browser. If this keeps happening, contact support.');
    expect(said.textContent).not.toMatch(INSTALL);
    expect(within(said).queryAllByRole('link')).toEqual([]);
    fireEvent.click(within(said).getByRole('button', { name: 'contact support' }));
    expect(bugReportRequest.get()?.surface).toBe('agent-in-browser');
  });

  it('says that the agent isn’t running once that is what it is', async () => {
    notice(true);
    await screen.findByText(/didn’t accept/);
    act(() => agentRefusesThisPage.set(false));
    expect(await screen.findByTestId('agent-in-browser')).toHaveTextContent('Your Citadel agent isn’t running.');
    expect(screen.getByRole('link', { name: /^Start or install the agent/ })).toBeInTheDocument();
  });

  it('puts the download suggestion away, on this computer', async () => {
    agentMode.set('worker');
    render(<MemoryRouter><AgentDownloadChip store={store} audience="this-device" layout="icon" /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.queryByTestId('agent-download-chip')).toBeNull();
    act(() => agentRefusesThisPage.set(false));
    expect(await screen.findByTestId('agent-download-chip')).toBeInTheDocument();
  });
});
