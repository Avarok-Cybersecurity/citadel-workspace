/**
 * Technical details' "Send a report" opens the failure reporter with this window's connection trace
 * in it, shown before it goes and removable there (ReportPreview).
 *
 * No mocks: the real dialog, the real reporter host, and the real trace, installed over an
 * in-memory store in place of the session store main.tsx gives it.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { BugReportHost } from '@/components/bug-report/BugReportHost';
import { installConnectionTrace, traceConnection, type ConnectionEvent } from '@/lib/bug-report/connection-trace';
import { bugReportRequest } from '@/lib/bug-report/request';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { releasedAgent } from '@/lib/agent-update/released-agent';

const MAC: Navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 } as unknown as Navigator;
const failing = (): Promise<void> => Promise.reject(new Error('WebSocket to the agent closed before opening (1006)'));

describe('a connection problem can be reported', () => {
  beforeAll(() => {
    let saved: readonly ConnectionEvent[] = [];
    installConnectionTrace('0a1b2c3d', { now: (): number => Date.UTC(2026, 11, 13, 9, 30), load: (): unknown => saved, save: (e: readonly ConnectionEvent[]): void => { saved = e; } });
  });

  beforeEach(() => {
    agentSeen.set('seen');
    agentMode.set('loopback');
    agentFacts.set({});
    releasedAgent.set(null);
    bugReportRequest.set(null);
  });

  it('opens the reporter from Technical details, with the connection trace to review', async () => {
    traceConnection('socket-down', '1006');
    render(<><ConnectionRetryModal isOpen onClose={(): void => undefined} onRetry={failing} navigatorRef={MAC} /><BugReportHost /></>);
    const dialog: HTMLElement = await screen.findByTestId('connection-retry-modal');
    const send: HTMLElement = within(within(dialog).getByTestId('connection-technical-details')).getByRole('button', { name: 'Send a report' });

    fireEvent.click(send);

    expect(bugReportRequest.get()).toEqual({ surface: 'agent-connection', opener: send });
    const reporter: HTMLElement = await screen.findByTestId('bug-report-dialog', undefined, { timeout: 5000 });
    // The dialog opens before its report is gathered (BugReportDialog's effect), so the section lands a commit later.
    const section: HTMLElement = await within(reporter).findByTestId('bug-report-section-connection', undefined, { timeout: 5000 });
    expect(section).toHaveTextContent('socket-down 1006');
    expect(within(section).getByTestId('bug-report-remove-all-connection')).toBeInTheDocument();
  });

  it('is offered only beside the details it reports', async () => {
    agentSeen.set('never');
    render(<ConnectionRetryModal isOpen onClose={(): void => undefined} onRetry={failing} navigatorRef={MAC} />);
    const dialog: HTMLElement = await screen.findByTestId('connection-retry-modal');
    await waitFor(() => expect(dialog).toHaveAttribute('data-state-kind', 'not-installed'));
    expect(within(dialog).queryByRole('button', { name: 'Send a report' })).toBeNull();
  });
});
