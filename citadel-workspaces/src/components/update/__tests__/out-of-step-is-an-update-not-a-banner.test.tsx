/**
 * A page and an agent built from different wire types (agent-update/types-step.ts). On the owner's
 * screens of 2026-12-20 this was a banner of two hashes above two other banners, during a normal
 * update. Now: with a newer page out, the page takes it without a press; during a restart and for a
 * grace after, nothing is said; only a mismatch that lasts with nothing newer to load is a row,
 * in plain words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { restartPhase } from '@/lib/agent-update/restart-controller';
import { pageTypesHash } from '@/lib/agent-update/types-step';
import { available, fakeUpdater, type FakeUpdater } from '@/lib/agent-update/__tests__/fake-updater';
import { offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { holdReload } from '@/lib/pwa/reload-safety';
import { MISMATCH_GRACE_MS } from '../use-update-surface';
import { mountUpdates, pass, resetUpdates, site, updateRows } from './update-rig';

const AGENT_TYPES: string = '817e85da29dedb9553554cf0b22174200e3320297e8bd23db99d157c41db2c7d';
const PAGE_TYPES: string = '9db6b441a84013e0a829a08cde583b56414650b8c1449bc776e9448195f6ceed';

/** The agent on 0.15.32, with nothing newer to offer; the page built from other types. */
function outOfStep(): FakeUpdater {
  const agent: FakeUpdater = fakeUpdater(null);
  agent.status = { ...agent.status, current: '0.15.32' };
  agentFacts.set({ typesHash: AGENT_TYPES });
  pageTypesHash.set(PAGE_TYPES);
  return agent;
}

let pageTaken: number;
const newerPage = (): void => { act(() => { offerDeployNotice({ reason: 'stale', accept: (): void => { pageTaken += 1; } }); }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  resetUpdates();
  site('0.15.32');
  pageTaken = 0;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('a page out of step with the agent', () => {
  it('takes the newer page without a press, once', async () => {
    outOfStep();
    mountUpdates();
    await pass();
    newerPage();
    await pass();
    expect(pageTaken).toBe(1);
    expect(screen.queryByTestId('update-incompatible')).toBeNull();
    expect(updateRows()).toBe(1);
    expect(screen.getByTestId('deploy-progress-head')).toBeInTheDocument();
  });

  it('waits for a call to end before reloading, and offers the reload meanwhile', async () => {
    outOfStep();
    const release: () => void = holdReload('call');
    mountUpdates();
    await pass();
    newerPage();
    await pass();
    expect(pageTaken).toBe(0);
    expect(screen.getByTestId('deploy-reload')).toBeInTheDocument();
    act(() => release());
    await pass();
    expect(pageTaken).toBe(1);
  });

  it('says nothing within the grace, then one plain row with one thing to do', async () => {
    outOfStep();
    mountUpdates();
    await pass(MISMATCH_GRACE_MS - 1_000);
    expect(updateRows()).toBe(0);
    await pass(1_000);
    const row: HTMLElement = screen.getByTestId('update-incompatible');
    expect(row).toHaveTextContent('Citadel Agent 0.15.32 and this page do not match, so some things may not work. Reload this page.');
    expect(row.textContent).not.toMatch(/817e85da|9db6b441/);
    expect(screen.getByTestId('update-incompatible-reload')).toBeInTheDocument();
    expect(updateRows()).toBe(1);
  });

  it('says nothing while the agent is being replaced, however long that takes', async () => {
    outOfStep();
    mountUpdates();
    await pass();
    act(() => restartPhase.set({ kind: 'restarting', target: '0.15.33', from: '0.15.32', deadlineAt: Date.now() + 120_000 }));
    await pass(MISMATCH_GRACE_MS * 3);
    expect(updateRows()).toBe(0);
    // NEGATIVE CONTROL: the same mismatch with no restart under way is said.
    act(() => restartPhase.set({ kind: 'idle' }));
    await pass();
    expect(screen.getByTestId('update-incompatible')).toBeInTheDocument();
  });

  it('is not said at all when the two were built from the same types', async () => {
    outOfStep();
    pageTypesHash.set(AGENT_TYPES);
    mountUpdates();
    await pass(MISMATCH_GRACE_MS * 2);
    expect(updateRows()).toBe(0);
  });

  it('with an agent that is ahead of the site, says the site is catching up and offers nothing to press', async () => {
    const agent: FakeUpdater = outOfStep();
    agent.status = { ...agent.status, current: '0.15.33' };
    mountUpdates();
    await pass(MISMATCH_GRACE_MS);
    expect(screen.getByTestId('update-incompatible')).toHaveTextContent('Citadel Agent 0.15.33 is newer than this site. The site is being updated, and this page reloads by itself when it is ready.');
    expect(screen.queryAllByRole('button')).toEqual([]);
    void available;
  });
});
