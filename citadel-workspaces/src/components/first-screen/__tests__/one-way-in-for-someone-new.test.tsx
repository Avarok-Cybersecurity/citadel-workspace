/**
 * The first screen asks "New to Citadel?" once: the card's "Create an account" (owner-approved
 * design, 2026-12-14), whose chooser offers setting up a new workspace. A second "New to Citadel?
 * Create a new workspace" link under the card answered the same question differently.
 *
 * And the agent download suggestion says what it is in words: three bare icons (download, (i), ×)
 * read as a stray widget, their names heard only by a screen reader.
 *
 * Real: FirstScreen and everything it draws, in a deployment that can create workspaces and on a
 * page running the in-page agent, where both used to show.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { UseOrphanSessionsResult } from '@/components/useOrphanSessions-types';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { FirstScreen } from '../FirstScreen';
import type { FirstScreenAccounts } from '../use-first-screen-accounts';
import { SIGN_IN_FORM } from './first-screen-fixture';

const NO_LIVE: UseOrphanSessionsResult = { sessions: [], answered: true } as unknown as UseOrphanSessionsResult;
const ACCOUNTS: FirstScreenAccounts = { live: NO_LIVE, saved: [], personOf: (): string => '', workspaceOf: (): string | null => null, isLive: (): boolean => false, unreadable: false, count: 0, settled: true };

beforeEach(() => {
  const meta: HTMLMetaElement = document.createElement('meta');
  meta.name = 'citadel-control-plane';
  meta.content = '/api';
  document.head.appendChild(meta);
  agentMode.set('worker');
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('meta[name="citadel-control-plane"]').forEach((m: Element): void => m.remove());
  agentMode.set('undecided');
});

function firstScreen(): void {
  render(<MemoryRouter><ConfirmDialogProvider><TooltipProvider><FirstScreen accounts={ACCOUNTS} computer={true} signIn={SIGN_IN_FORM} formOpen={false} onSignIn={vi.fn()} onSignInAs={vi.fn()} onCreateAccount={vi.fn()} /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>);
}

describe('the first screen, for someone new', () => {
  it('asks "New to Citadel?" once, and answers with the card\'s "Create an account"', () => {
    firstScreen();
    expect(screen.getAllByText(/New to Citadel\?/)).toHaveLength(1);
    expect(screen.getByTestId('create-account-button')).toBeInTheDocument();
    expect(screen.queryByTestId('create-workspace-link')).toBeNull();
  });

  it('says in words what the agent download suggestion is', async () => {
    firstScreen();
    const chip: HTMLElement = await screen.findByTestId('agent-download-chip');
    expect(chip).toHaveTextContent(AGENT_SETUP_COPY.inPageChip.label);
  });
});
