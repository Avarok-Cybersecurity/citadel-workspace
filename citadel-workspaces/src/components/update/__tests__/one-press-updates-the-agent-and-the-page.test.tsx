/**
 * The owner's rule (2026-12-20): a person presses "update" at most once. One press installs the
 * agent's newer version, then loads the page's newer build, in that order, with one banner
 * throughout and nothing to confirm or close. An agent that does not come back stops the update
 * before any reload and says why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { RESTART_DEADLINE_MS } from '@/lib/agent-update/restart-flow';
import { available, fakeUpdater, type FakeUpdater } from '@/lib/agent-update/__tests__/fake-updater';
import { offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { UPDATED_PILL_MS } from '@/lib/pwa/updated-mark';
import { mountUpdates, pass, resetUpdates, updateRows } from './update-rig';

const OLD: string = '0.15.32';
const NEW: string = '0.15.33';

/** An agent on OLD with NEW downloaded and verified. */
function agentWithUpdate(): FakeUpdater {
  const agent: FakeUpdater = fakeUpdater({ ...available(true, NEW), current: OLD });
  agent.status = { ...agent.status, current: OLD };
  return agent;
}

/** The agent restarts into NEW: a new socket, and its status says so. */
async function agentComesBack(agent: FakeUpdater): Promise<void> {
  agent.silent = false;
  agent.status = { ...agent.status, current: NEW, available: null };
  await act(async (): Promise<void> => {
    eventEmitter.emit('on-ws-connection-success');
    await vi.advanceTimersByTimeAsync(0);
  });
}

let pageTaken: number;
function newerPage(): void {
  act(() => { offerDeployNotice({ reason: 'stale', accept: (): void => { pageTaken += 1; } }); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  resetUpdates();
  pageTaken = 0;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('one press', () => {
  it('offers the agent and the page as one banner with one button', async () => {
    agentWithUpdate();
    mountUpdates();
    await pass();
    newerPage();
    expect(updateRows()).toBe(1);
    expect(screen.getByTestId('deploy-banner')).toHaveTextContent(`Citadel Agent ${NEW} and this page update together. You stay signed in`);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Update']);
  });

  it('installs the agent, then takes the page, with nothing to confirm and nothing to close', async () => {
    const agent: FakeUpdater = agentWithUpdate();
    mountUpdates();
    await pass();
    newerPage();
    agent.silent = true;
    fireEvent.click(screen.getByTestId('deploy-reload'));
    await pass();
    expect(agent.asked.map(([v]) => v)).toContain('UpdateApply');
    expect(screen.queryByTestId('agent-update-confirm')).toBeNull();
    expect(screen.getByTestId('deploy-progress-head')).toHaveTextContent(`Updating Citadel Agent to ${NEW}`);
    expect(pageTaken).toBe(0);
    expect(updateRows()).toBe(1);

    await agentComesBack(agent);
    expect(pageTaken).toBe(1);
    expect(screen.getByTestId('deploy-progress-head')).toHaveTextContent('Downloading the update');
    expect(updateRows()).toBe(1);
    expect(screen.queryByText(/is installed/)).toBeNull();
    expect(screen.queryByText('Close')).toBeNull();
  });

  it('stops at an agent that never comes back: its reason, Try again, and no reload', async () => {
    const agent: FakeUpdater = agentWithUpdate();
    mountUpdates();
    await pass();
    newerPage();
    fireEvent.click(screen.getByTestId('deploy-reload'));
    await pass(RESTART_DEADLINE_MS - 1_000);
    expect(screen.getByTestId('deploy-banner')).not.toHaveAttribute('data-failed');
    await pass(1_000);
    expect(screen.getByTestId('deploy-banner')).toHaveAttribute('data-failed');
    expect(screen.getByTestId('deploy-failed-why')).toHaveTextContent(`did not come back as ${NEW}`);
    expect(screen.getByTestId('deploy-try-again')).toBeInTheDocument();
    expect(pageTaken).toBe(0);
    expect(updateRows()).toBe(1);
    expect(agent.asked.filter(([v]) => v === 'UpdateApply')).toHaveLength(1);
  });

  it('with only the agent newer, ends without a reload, says it is installed, and goes away by itself', async () => {
    const agent: FakeUpdater = agentWithUpdate();
    mountUpdates();
    await pass();
    expect(screen.getByTestId('deploy-banner')).toHaveTextContent(`Citadel Agent ${NEW} is available`);
    agent.silent = true;
    fireEvent.click(screen.getByTestId('deploy-reload'));
    await pass();
    await agentComesBack(agent);
    expect(screen.getByTestId('deploy-progress-head')).toHaveTextContent(`Citadel Agent ${NEW} is installed`);
    expect(screen.queryAllByRole('button')).toEqual([]);
    await pass(UPDATED_PILL_MS);
    expect(updateRows()).toBe(0);
    expect(pageTaken).toBe(0);
  });

  it('an agent-only offer can be put off, and stays off', async () => {
    agentWithUpdate();
    mountUpdates();
    await pass();
    fireEvent.click(screen.getByTestId('update-later'));
    expect(updateRows()).toBe(0);
    // NEGATIVE CONTROL: a newer page is still offered, and cannot be put off.
    newerPage();
    expect(updateRows()).toBe(1);
    expect(screen.queryByTestId('update-later')).toBeNull();
  });
});
