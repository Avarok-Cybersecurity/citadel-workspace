/**
 * /agent#about and /agent#updates select their tab; no agent means the install steps on both;
 * and the page is read from the agent, not assumed.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, fireEvent, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Agent, { tabFromHash } from '../Agent';
import { agentUpdate, updaterSettings } from '@/lib/agent-update/update-state';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { available, fakeUpdater, type FakeUpdater } from '@/lib/agent-update/__tests__/fake-updater';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';

beforeEach(() => { agentUpdate.set(null); updaterSettings.set(null); agentMode.set('undecided'); });

const at = (hash: string): JSX.Element => <MemoryRouter initialEntries={[`/agent${hash}`]}><Agent /></MemoryRouter>;

describe('the agent page', () => {
  it('reads the tab from the hash, About by default', () => {
    expect(tabFromHash('#updates')).toBe('updates');
    expect(tabFromHash('#about')).toBe('about');
    expect(tabFromHash('#apps')).toBe('apps');
    expect(tabFromHash('')).toBe('about');
    expect(tabFromHash('#nonsense')).toBe('about');
  });

  it('#updates opens the Updates tab with the full status', async () => {
    fakeUpdater(available(true));
    render(at('#updates'));
    expect(await screen.findByTestId('agent-update-status')).toHaveAttribute('data-state', 'ready');
    expect(screen.getByTestId('agent-tab-updates')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('agent-version-card')).toBeNull();
  });

  it('#about opens About: version, verified badge, links, a compact status and the workspace build', async () => {
    fakeUpdater(null);
    render(at('#about'));
    expect(await screen.findByTestId('agent-version-card')).toHaveTextContent('0.8.8');
    expect(screen.getByTestId('agent-verified-badge')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download page/ })).toHaveAttribute('href', expect.stringContaining('releases'));
    expect(screen.getByTestId('agent-logs-hint')).toHaveTextContent('Show logs');
    expect(screen.getByTestId('agent-workspace-build')).toBeInTheDocument();
    expect(screen.getAllByText('Citadel Agent is up to date')[0]).toBeInTheDocument();
  });

  it('View updates moves from About to Updates', async () => {
    fakeUpdater(null);
    render(at('#about'));
    fireEvent.click(await screen.findByTestId('agent-open-updates'));
    expect(await screen.findByTestId('agent-tab-updates')).toHaveAttribute('aria-selected', 'true');
  });

  it('with no agent answering, both tabs say to install it and show the install steps', async () => {
    registerConversationSender(async (): Promise<void> => { throw new Error('socket closed'); });
    const first: RenderResult = render(at('#about'));
    expect(await screen.findByText('Install the Citadel Agent to see its version and updates')).toBeInTheDocument();
    expect(screen.getByTestId('agent-setup')).toBeInTheDocument();
    first.unmount();
    render(at('#updates'));
    expect(await screen.findByText('Install the Citadel Agent to see its version and updates')).toBeInTheDocument();
    expect(screen.getByTestId('agent-setup')).toBeInTheDocument();
  });

  it('NEGATIVE CONTROL: with an agent, the install steps are not shown', async () => {
    fakeUpdater(null);
    render(at('#updates'));
    await screen.findByTestId('agent-update-status');
    expect(screen.queryByTestId('agent-missing')).toBeNull();
  });

  // A phone, or a computer whose installed agent did not answer, runs the in-page agent. It answers
  // the updater too (requests/update_in_page.rs): its crate's version and "no updater". The page drew
  // that as an installed agent: "Version 0.1.0", an operating system guessed from the browser, and
  // "The last update attempt did not finish".
  it('the in-page agent is not an installed one: nothing about an installed agent is drawn', async () => {
    const inPage: FakeUpdater = fakeUpdater(null);
    inPage.status = { ...inPage.status, current: '0.1.0', auto_install: false, last_checked: null, last_error: 'The in-page agent has no updater: it is updated with the page that serves it' };
    agentMode.set('worker');
    render(at('#about'));
    expect(await screen.findByTestId(/^agent-(missing|for-a-computer)$/)).toBeInTheDocument();
    expect(screen.queryByTestId('agent-version-card')).toBeNull();
    expect(screen.queryByText('0.1.0')).toBeNull();
    expect(screen.queryByTestId('agent-update-status')).toBeNull();
  });

  it('NEGATIVE CONTROL: the installed agent on loopback still shows its version', async () => {
    fakeUpdater(null);
    agentMode.set('loopback');
    render(at('#about'));
    expect(await screen.findByTestId('agent-version-card')).toHaveTextContent('0.8.8');
  });
});
