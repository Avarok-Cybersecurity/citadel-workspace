/**
 * Every screen that tells a visitor to install the agent renders `AgentSetup`, or -- the
 * connection dialog, since its 2026-12-13 redesign -- the same pieces from components/agent-setup
 * (ModalInstall), not its own instructions. The audit found two such screens; if a third appears, add it here, and
 * `agent-setup-has-one-home.test.ts` fails meanwhile if it writes the steps out itself.
 *
 * No mocks: the retry dialog is given its own `onRetry` (a promise that never settles), so
 * it neither touches the socket layer nor closes itself while the assertion runs.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { ClaimStep } from '@/components/create-workspace/ClaimStep';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import userEvent from '@testing-library/user-event';

const MAC: Navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 } as unknown as Navigator;

const never = (): Promise<void> => new Promise<void>(() => undefined);

describe('call sites', () => {
  it('the connection dialog, on a device that never reached an agent, renders the shared install pieces', async () => {
    agentSeen.set('never');
    render(<ConnectionRetryModal isOpen onClose={() => undefined} onRetry={never} navigatorRef={MAC} />);
    const dialog: HTMLElement = await screen.findByTestId('connection-retry-modal');
    expect(within(dialog).getByTestId('agent-download-macos-app')).toHaveTextContent(AGENT_SETUP_COPY.modal.buttons.mac);
    await userEvent.click(within(dialog).getByText(AGENT_SETUP_COPY.advanced.toggle));
    expect(within(dialog).getByText(AGENT_SETUP_COPY.advanced.archivesHeading)).toBeVisible();
  });

  it('the create-workspace claim step renders the shared setup, full, under its own heading', () => {
    render(<ClaimStep api={{ reissueClaimCode: async (): Promise<never> => { throw new Error('not asked for here'); } }} workspaceHost="acme.example.com" claimCode={undefined} onOpenWorkspace={() => undefined} />);
    const next: HTMLElement = screen.getByTestId('claim-next');
    expect(within(next).getByRole('heading', { name: `1. ${AGENT_SETUP_COPY.downloadHeading}` })).toBeInTheDocument();
    expect(within(next).getByTestId('agent-setup')).toHaveAttribute('data-layout', 'full');
  });
});
